// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Quotes} from "../Quotes.sol";
import {Mailslot, MailslotFactory} from "../../src/Mailslot.sol";
import {OneClickQuote, Quote} from "../../src/OneClickQuote.sol";
import {SCL_sha512} from "scl/hash/SCL_sha512.sol";
import {n} from "scl/fields/SCL_wei25519.sol";

contract MockERC20R {
    mapping(address => uint256) public balanceOf;
    function transfer(address to, uint256 v) external returns (bool) { balanceOf[msg.sender] -= v; balanceOf[to] += v; return true; }
}

/// Review checks. Quotes with made-up numbers, signed with a test key (test/Quotes.sol).
contract ReviewTest is Quotes {
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant BACKUP = address(0xBAC0);
    MailslotFactory f = MailslotFactory(0xFaCade0000000000000000000000000000000001);
    string ua;
    address slot;

    function setUp() public {
        deployCodeTo("Mailslot.sol:MailslotFactory", address(f));
        trustTestKey(f);
        vm.etch(USDT, address(new MockERC20R()).code);
        ua = vm.readLine("test/ua.txt");
        slot = f.slotOf(ua, BACKUP);
    }

    function warpTo(Quote memory q) internal {
        vm.warp(this.time(q.timestamp) + 20);
    }

    function time(string calldata v) external pure returns (uint256) { return OneClickQuote.time(v); }

    /// Ed25519 S malleability: S + L is the same signature mathematically, must be rejected.
    function test_s_plus_L_rejected() public {
        Quote memory q = load("usdt");
        warpTo(q);
        deal(USDT, slot, q.amount);
        uint256 scalar = SCL_sha512.Swap256(uint256(q.s));
        q.s = bytes32(SCL_sha512.Swap256(scalar + n));
        f.open(ua, BACKUP);
        vm.expectRevert(Mailslot.NotSigned.selector);
        Mailslot(payable(slot)).forward(USDT, q);
    }

    /// v2 (after this review): only the whole balance may be forwarded, so half is refused.
    function test_half_portion_is_refused() public {
        Quote memory q = load("usdt3"); // 3 USDT
        warpTo(q);
        deal(USDT, slot, 6e18);
        f.open(ua, BACKUP);
        vm.expectRevert(Mailslot.BadAmount.selector);
        Mailslot(payable(slot)).forward(USDT, q);
    }

    /// v2 value rule on the forward of Dec 24 (test/forwards.json): out plus the signed payout fee must reach 98.5 percent of in.
    function test_value_rule_headroom() public pure {
        uint256 inUsd = 8_087_203; // millionths of a dollar
        uint256 outUsd = 7_774_263;
        uint256 feeUsd = 32_000 * outUsd / 1_000_523;
        uint256 minOut = inUsd * 9850 / 10_000;
        uint256 headroom = outUsd + feeUsd - minOut;
        assertLt(headroom * 10_000 / inUsd, 230); // under 2.3 percent of the input, once per balance (was 4.5 plus 35 cents a portion)
    }
}
