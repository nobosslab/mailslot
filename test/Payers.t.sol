// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;
import {Test} from "forge-std/Test.sol";
import {MockERC20, Lib} from "./Mailslot.t.sol";
import {MailslotFactory} from "../src/Mailslot.sol";
import {Quote} from "../src/OneClickQuote.sol";
/// Real quotes that name the payers in connectedWallets (one, and two plus a sessionId). 1Click does not sign that field, so they verify as they are.
contract PayersTest is Test {
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant BACKUP = address(0xBAC0);
    MailslotFactory f = MailslotFactory(0xFaCade0000000000000000000000000000000001);
    Lib lib = new Lib();
    string ua;
    address slot;

    function setUp() public {
        deployCodeTo("Mailslot.sol:MailslotFactory", address(f));
        vm.etch(USDT, address(new MockERC20()).code);
        ua = vm.readLine("test/ua.txt");
        slot = f.slotOf(ua, BACKUP);
    }

    function loadPayers(string memory k) internal returns (Quote memory q) {
        string memory j = vm.readFile("test/quotes-payers.json");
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
        vm.warp(lib.time(q.timestamp) + 20);
        deal(USDT, slot, q.amount);
    }
    function test_quote_naming_one_payer() public { Quote memory q = loadPayers("cw1"); f.openAndForward(ua, BACKUP, USDT, q); assertEq(MockERC20(USDT).balanceOf(slot), 0); assertEq(MockERC20(USDT).balanceOf(q.depositAddress), q.amount); }
    function test_quote_naming_two_payers() public { Quote memory q = loadPayers("cw2"); f.openAndForward(ua, BACKUP, USDT, q); assertEq(MockERC20(USDT).balanceOf(slot), 0); assertEq(MockERC20(USDT).balanceOf(q.depositAddress), q.amount); }
}
