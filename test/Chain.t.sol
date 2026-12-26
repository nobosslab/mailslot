// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Quotes} from "./Quotes.sol";
import {MockERC20} from "./Mailslot.t.sol";
import {Mailslot, MailslotFactory} from "../src/Mailslot.sol";
import {Quote} from "../src/OneClickQuote.sol";

/// Three forwards that happened on BNB Chain, played again with this source: the same factory address, slot and second, the
/// quotes 1Click signed, its own key. script/fixture.mjs read them from the transactions. The token is a mock.
/// No network needed.
contract ChainTest is Quotes {
    MailslotFactory constant LIVE = MailslotFactory(0xca1129D38742FA3c7fCa4A8eF8D69bE74BeA05b7);
    address constant SLOT = 0x228Ad8306884C4fE019DcAb68827F283B8909672;
    string constant FILE = "test/forwards.json";

    function replay(string memory day) internal {
        string memory j = vm.readFile(FILE);
        string memory p = string.concat(".", day, ".");
        string memory zcash = vm.parseJsonString(j, string.concat(p, "zcash"));
        address backup = vm.parseJsonAddress(j, string.concat(p, "backup"));
        address token = vm.parseJsonAddress(j, string.concat(p, "token"));
        Quote memory q = load(FILE, day);
        assertEq(vm.parseJsonAddress(j, string.concat(p, "factory")), address(LIVE));
        vm.setNonce(address(LIVE), 1); // as for every new contract, so the implementation gets its address of BNB Chain
        deployCodeTo("Mailslot.sol:MailslotFactory", address(LIVE));
        assertEq(LIVE.slotOf(zcash, backup), SLOT);
        vm.etch(token, address(new MockERC20()).code);
        deal(token, SLOT, q.amount);
        vm.warp(vm.parseJsonUint(j, string.concat(p, "time")));
        // One unit of the token less, and it is not the text 1Click signed.
        Quote memory other = load(FILE, day);
        other.amount -= 1;
        deal(token, SLOT, other.amount);
        LIVE.open(zcash, backup);
        vm.expectRevert(Mailslot.NotSigned.selector);
        Mailslot(payable(SLOT)).forward(token, other);
        deal(token, SLOT, q.amount);
        vm.prank(address(0xA11CE)); // anybody
        LIVE.openAndForward(zcash, backup, token, q);
        assertEq(MockERC20(token).balanceOf(q.depositAddress), q.amount);
        assertEq(MockERC20(token).balanceOf(SLOT), 0);
    }

    function test_forward_of_dec_23() public { replay("dec23"); }
    function test_forward_of_dec_24() public { replay("dec24"); }
    function test_forward_of_dec_25() public { replay("dec25"); }
}
