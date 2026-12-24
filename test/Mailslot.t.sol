// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console} from "forge-std/Test.sol";
import {Mailslot, MailslotFactory} from "../src/Mailslot.sol";
import {OneClickQuote, Quote} from "../src/OneClickQuote.sol";

contract MockERC20 {
    mapping(address => uint256) public balanceOf;
    function transfer(address to, uint256 v) external returns (bool) { balanceOf[msg.sender] -= v; balanceOf[to] += v; return true; }
}

contract Lib {
    function time(string calldata v) external pure returns (uint256) { return OneClickQuote.time(v); }
    function usd(string calldata v) external pure returns (uint256) { return OneClickQuote.usd(v); }
    function base58(bytes32 h) external pure returns (string memory) { return string(OneClickQuote.base58(h)); }
}

/// The quotes in test/quotes.json are real answers of NEAR Intents' 1Click, signed for this very slot. No network needed.
contract MailslotTest is Test {
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant USDC = 0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d;
    address constant BACKUP = address(0xBAC0);
    MailslotFactory f = MailslotFactory(0xFaCade0000000000000000000000000000000001);
    Lib lib = new Lib();
    string ua;
    address slot;

    function setUp() public {
        deployCodeTo("Mailslot.sol:MailslotFactory", address(f));
        vm.etch(USDT, address(new MockERC20()).code);
        vm.etch(USDC, address(new MockERC20()).code);
        ua = vm.readLine("test/ua.txt");
        slot = f.slotOf(ua, BACKUP);
    }

    function load(string memory k) internal view returns (Quote memory q) {
        string memory j = vm.readFile("test/quotes.json");
        string memory p = string.concat(".", k, ".");
        q.amount = vm.parseJsonUint(j, string.concat(p, "amount"));
        q.amountOut = vm.parseJsonUint(j, string.concat(p, "amountOut"));
        q.minAmountOut = vm.parseJsonUint(j, string.concat(p, "minAmountOut"));
        q.refundFee = vm.parseJsonUint(j, string.concat(p, "refundFee"));
        q.withdrawFee = vm.parseJsonUint(j, string.concat(p, "withdrawFee"));
        q.slippageBps = vm.parseJsonUint(j, string.concat(p, "slippageBps"));
        q.timeEstimate = vm.parseJsonUint(j, string.concat(p, "timeEstimate"));
        q.depositAddress = vm.parseJsonAddress(j, string.concat(p, "depositAddress"));
        q.amountInFormatted = vm.parseJsonString(j, string.concat(p, "amountInFormatted"));
        q.amountInUsd = vm.parseJsonString(j, string.concat(p, "amountInUsd"));
        q.amountOutFormatted = vm.parseJsonString(j, string.concat(p, "amountOutFormatted"));
        q.amountOutUsd = vm.parseJsonString(j, string.concat(p, "amountOutUsd"));
        q.deadline = vm.parseJsonString(j, string.concat(p, "deadline"));
        q.timeWhenInactive = vm.parseJsonString(j, string.concat(p, "timeWhenInactive"));
        q.timestamp = vm.parseJsonString(j, string.concat(p, "timestamp"));
        q.r = vm.parseJsonBytes32(j, string.concat(p, "r"));
        q.s = vm.parseJsonBytes32(j, string.concat(p, "s"));
    }

    function ready(string memory k, address token) internal returns (Quote memory q) {
        q = load(k);
        vm.warp(lib.time(q.timestamp) + 20);
        if (token == address(0)) vm.deal(slot, q.amount);
        else deal(token, slot, q.amount);
    }

    function bal(address token, address who) internal view returns (uint256) {
        return token == address(0) ? who.balance : MockERC20(token).balanceOf(who);
    }

    function pays(string memory k, address token) internal {
        Quote memory q = ready(k, token);
        assertEq(slot.code.length, 0, "paid before it exists");
        vm.prank(address(0xA11CE)); // anybody
        uint256 g = gasleft();
        f.openAndForward(ua, BACKUP, token, q);
        console.log(k, "gas with creation", g - gasleft());
        assertEq(bal(token, q.depositAddress), q.amount);
        assertEq(bal(token, slot), 0);
    }

    function test_usdt() public { pays("usdt", USDT); }
    function test_small_payment() public { pays("usdt3", USDT); }
    function test_usdc() public { pays("usdc", USDC); }
    function test_bnb() public { pays("bnb", address(0)); }

    function rejects(Quote memory q, bytes4 why) internal {
        f.open(ua, BACKUP);
        vm.expectRevert(why);
        Mailslot(payable(slot)).forward(USDT, q);
        assertEq(MockERC20(USDT).balanceOf(slot), 10e18, "money stays");
    }

    function test_thief_with_a_real_quote_for_his_own_address() public {
        ready("usdt", USDT);
        rejects(load("thief"), Mailslot.NotSigned.selector);
    }

    function test_changed_deposit_address() public {
        Quote memory q = ready("usdt", USDT);
        q.depositAddress = address(0xBAD);
        rejects(q, Mailslot.NotSigned.selector);
    }

    function test_changed_value() public {
        Quote memory q = ready("usdt", USDT);
        q.amountOutUsd = "9.900000";
        rejects(q, Mailslot.NotSigned.selector);
    }

    function test_smuggled_field() public {
        Quote memory q = ready("usdt", USDT);
        q.timestamp = '2026-12-22T20:13:35.047Z","x":"';
        rejects(q, OneClickQuote.BadCharacter.selector);
        q = load("usdt");
        q.amountInFormatted = '10.0","recipient":"u1';
        rejects(q, OneClickQuote.BadCharacter.selector);
    }

    function test_old_quote() public {
        Quote memory q = ready("usdt", USDT);
        vm.warp(block.timestamp + 16 minutes);
        rejects(q, Mailslot.Stale.selector);
    }

    function test_bad_price() public {
        Quote memory q = ready("usdt", USDT);
        // Out 9.62 plus the signed payout fee (32000 of 1404362 zatoshi, 0.219) is 9.839, below 98.5 percent of 9.992 = 9.842
        q.amountOutUsd = "9.62";
        rejects(q, Mailslot.BadPrice.selector);
        q = load("usdt");
        q.slippageBps = 301;
        rejects(q, Mailslot.BadPrice.selector);
        q.slippageBps = 0; // would make the swap fail and park the money
        rejects(q, Mailslot.BadPrice.selector);
        q = load("usdt");
        q.amountOut = 0;
        rejects(q, Mailslot.BadPrice.selector);
    }

    function test_deadline_at_most_3_hours_of_holding() public {
        Quote memory q = ready("usdt", USDT);
        q.deadline = "2026-12-25T23:16:30.000Z"; // signed at 20:16:29 three days before, plus 3 hours and 1 second
        rejects(q, Mailslot.Stale.selector);
    }

    function test_refund_fee_capped() public {
        Quote memory q = ready("usdt", USDT);
        q.refundFee = 2e17 + 1; // over 2 percent of 10 USDT
        rejects(q, Mailslot.BadAmount.selector);
    }

    function test_whole_balance_only() public {
        Quote memory q = ready("usdt", USDT);
        deal(USDT, slot, 10e18 + 1);
        f.open(ua, BACKUP);
        vm.expectRevert(Mailslot.BadAmount.selector);
        Mailslot(payable(slot)).forward(USDT, q);
    }

    function test_same_quote_twice() public {
        Quote memory q = ready("usdt", USDT);
        f.openAndForward(ua, BACKUP, USDT, q);
        deal(USDT, slot, 10e18);
        rejects(q, Mailslot.AlreadyUsed.selector);
    }

    function test_no_grinding() public {
        Quote memory q = ready("usdt3", USDT);
        deal(USDT, slot, 10e18);
        rejects(q, Mailslot.BadAmount.selector);
        q = load("usdt");
        q.amount = 10e18 + 1;
        rejects(q, Mailslot.BadAmount.selector);
    }

    function test_wrong_token() public {
        Quote memory q = ready("usdt", USDT);
        deal(USDC, slot, 10e18);
        f.open(ua, BACKUP);
        vm.expectRevert(Mailslot.NotSigned.selector);
        Mailslot(payable(slot)).forward(USDC, q);
        vm.expectRevert(Mailslot.UnknownToken.selector);
        this.assetOf(address(1));
    }
    function assetOf(address t) external view returns (string memory) { return f_impl().asset(t); }
    function f_impl() internal view returns (Mailslot) { return Mailslot(payable(f.implementation())); }

    function test_rescue_only_by_backup() public {
        ready("usdt", USDT);
        f.open(ua, BACKUP);
        vm.expectRevert(Mailslot.NotBackup.selector);
        Mailslot(payable(slot)).rescue(USDT, address(this));
        vm.prank(BACKUP);
        Mailslot(payable(slot)).rescue(USDT, address(0x5AFE));
        assertEq(MockERC20(USDT).balanceOf(address(0x5AFE)), 10e18);
    }

    /// Signs like a Zcash wallet: double SHA-256 over the usual prefix, the length and the text.
    function zcashSign(uint256 key, string memory text) internal pure returns (uint8, bytes32, bytes32) {
        bytes memory m = abi.encodePacked(hex"165a63617368205369676e6564204d6573736167653a0a", uint8(bytes(text).length), text);
        return vm.sign(key, sha256(abi.encodePacked(sha256(m))));
    }

    function test_rescue_with_a_zcash_wallet() public {
        ready("usdt", USDT);
        uint256 key = 0x5EC2E7;
        address to = address(0x5AFE);
        Mailslot m = Mailslot(payable(f.open(ua, vm.addr(key))));
        deal(USDT, address(m), 7e18);
        vm.deal(address(m), 1 ether);
        (uint8 v, bytes32 r, bytes32 s) = zcashSign(key, m.rescueText(USDT, to));
        vm.expectRevert(Mailslot.NotBackup.selector);
        m.rescueSigned(USDT, address(0xBAD), v, r, s);
        vm.expectRevert(Mailslot.NotBackup.selector);
        m.rescueSigned(address(0), to, v, r, s);
        m.rescueSigned(USDT, to, v, r, s);
        assertEq(MockERC20(USDT).balanceOf(to), 7e18);
        vm.expectRevert(Mailslot.NotBackup.selector); // not twice
        m.rescueSigned(USDT, to, v, r, s);
        (v, r, s) = zcashSign(key, m.rescueText(address(0), to));
        m.rescueSigned(address(0), to, v + 4, r, s); // as a Zcash wallet writes it for a compressed key
        assertEq(to.balance, 1 ether);
        console.log(m.rescueText(USDT, to));
    }

    function test_no_backup_means_no_rescue() public {
        Mailslot m = Mailslot(payable(f.open(ua, address(0))));
        vm.expectRevert(Mailslot.NotBackup.selector);
        m.rescueSigned(USDT, address(this), 0, 0, 0);
        vm.expectRevert(Mailslot.NotBackup.selector);
        m.rescue(USDT, address(this));
    }

    function test_implementation_is_harmless() public {
        Mailslot m = f_impl();
        vm.expectRevert();
        m.settings();
        vm.expectRevert();
        m.rescue(USDT, address(this));
    }

    function test_addresses() public {
        assertEq(f.open(ua, BACKUP), slot);
        assertEq(f.open(ua, BACKUP), slot, "twice is fine");
        assertTrue(f.slotOf(ua, address(0)) != slot);
        (string memory z, address b) = Mailslot(payable(slot)).settings();
        assertEq(z, ua);
        assertEq(b, BACKUP);
        vm.expectRevert(MailslotFactory.NotShielded.selector);
        f.open("t1Rv4exT7bqhZqi2j7xz8bUHDMxwosrjADU", BACKUP);
    }

    function test_helpers() public view {
        assertEq(lib.time("1970-01-01T00:00:00.000Z"), 0);
        assertEq(lib.time("2024-02-29T23:59:59.999Z"), 1709251199);
        assertEq(lib.time("2026-12-22T20:13:35.047Z"), 1797970415);
        assertEq(lib.usd("9.992050000000"), 9992050);
        assertEq(lib.usd("1000"), 1000e6);
        assertEq(lib.usd("0.5"), 500000);
        assertEq(lib.base58(bytes32(uint256(57))), "1111111111111111111111111111111z");
        assertEq(lib.base58(sha256("hello world")), "DULfJyE3WQqNxy3ymuhAChyNR3yufT88pmqvAazKFMG4");
    }
}
