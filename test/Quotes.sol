// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {MailslotFactory} from "../src/Mailslot.sol";
import {OneClickQuote, Quote} from "../src/OneClickQuote.sol";

/// Reads the quotes that script/fixture.mjs wrote. Those in test/quotes.json have made-up numbers and are signed with a test key.
abstract contract Quotes is Test {
    /// Puts the test key in the place of 1Click's three numbers in the code of the implementation. Nothing else changes.
    function trustTestKey(MailslotFactory f) internal {
        address impl = f.implementation();
        string memory j = vm.readFile("test/quotes.json");
        bytes memory code = impl.code;
        swap(code, bytes32(OneClickQuote.KEY_X), vm.parseJsonBytes32(j, ".key.x"));
        swap(code, bytes32(OneClickQuote.KEY_Y), vm.parseJsonBytes32(j, ".key.y"));
        swap(code, bytes32(OneClickQuote.KEY), vm.parseJsonBytes32(j, ".key.bytes"));
        vm.etch(impl, code);
    }

    function swap(bytes memory code, bytes32 from, bytes32 to) private pure {
        uint256 found;
        for (uint256 i = 32; i <= code.length; ++i) {
            bytes32 here;
            assembly ("memory-safe") { here := mload(add(code, i)) }
            if (here != from) continue;
            assembly ("memory-safe") { mstore(add(code, i), to) }
            ++found;
        }
        require(found > 0, "the key is not in the code");
    }

    function load(string memory k) internal view returns (Quote memory) { return load("test/quotes.json", k); }

    function load(string memory file, string memory k) internal view returns (Quote memory q) {
        string memory j = vm.readFile(file);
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
}
