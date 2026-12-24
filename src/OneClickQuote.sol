// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SCL_EIP6565} from "scl/lib/libSCL_EIP6565.sol";
import {SCL_sha512} from "scl/hash/SCL_sha512.sol";
import {p, a, n, gx, gy} from "scl/fields/SCL_wei25519.sol";
import {LibString} from "solady/utils/LibString.sol";

/// The parts of a NEAR Intents 1Click quote that change from quote to quote.
/// Everything else in the signed text is written by this library, so a caller cannot smuggle in another field.
struct Quote {
    uint256 amount; // in token units, the service calls it amountIn
    uint256 amountOut; // in zatoshi, 1 ZEC = 1e8
    uint256 minAmountOut;
    uint256 refundFee;
    uint256 withdrawFee;
    uint256 slippageBps;
    uint256 timeEstimate;
    address depositAddress; // where the service wants the tokens
    string amountInFormatted;
    string amountInUsd;
    string amountOutFormatted;
    string amountOutUsd;
    string deadline;
    string timeWhenInactive;
    string timestamp;
    bytes32 r; // Ed25519 signature
    bytes32 s;
}

/// @notice Rebuilds the exact text 1Click signs and checks its Ed25519 signature.
/// The signed message is base58(sha256(json)), json has its keys in alphabetical order.
library OneClickQuote {
    using LibString for uint256;
    using LibString for address;

    /// 1Click's signing key ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc as a point on the Weierstrass form of the
    /// curve and in its usual 32 bytes. script/key.py derives these numbers.
    uint256 internal constant KEY_X = 0x241600b585fac82f69be422e24877b3c363ac4b0d0a4bb474ea3cf062e510d7e;
    uint256 internal constant KEY_Y = 0x1ec181b65381de3c683155cb332801bc0ba2dd32adfa53c0993b5a6770784bdb;
    uint256 internal constant KEY = 0x0cb7e949e3871ecf284a50b8e774ab29b3f7b2363e398cef1df2e94457b7e943;

    error BadCharacter();

    function json(Quote calldata q, string memory originAsset, address refundTo, string memory recipient)
        internal
        pure
        returns (bytes memory)
    {
        return bytes.concat(amounts(q), addresses(q, originAsset, recipient), rest(q, refundTo));
    }

    // Three parts, because the compiler cannot hold more values at once.
    function amounts(Quote calldata q) private pure returns (bytes memory) {
        string memory amount = q.amount.toString();
        bytes memory first = abi.encodePacked(
            '{"amount":"', amount, '","amountIn":"', amount, '","amountInFormatted":"', plain(q.amountInFormatted)
        );
        return abi.encodePacked(
            first,
            '","amountInUsd":"', plain(q.amountInUsd),
            '","amountOut":"', q.amountOut.toString(),
            '","amountOutFormatted":"', plain(q.amountOutFormatted),
            '","amountOutUsd":"', plain(q.amountOutUsd)
        );
    }

    function addresses(Quote calldata q, string memory originAsset, string memory recipient) private pure returns (bytes memory) {
        bytes memory first = abi.encodePacked(
            '","deadline":"', plain(q.deadline), '","depositAddress":"', q.depositAddress.toHexStringChecksummed()
        );
        return abi.encodePacked(
            first,
            '","depositType":"ORIGIN_CHAIN","destinationAsset":"nep141:zec.omft.near","dry":false,"minAmountIn":"', q.amount.toString(),
            '","minAmountOut":"', q.minAmountOut.toString(),
            '","originAsset":"', originAsset,
            '","recipient":"', recipient
        );
    }

    function rest(Quote calldata q, address refundTo) private pure returns (bytes memory) {
        bytes memory first = abi.encodePacked(
            '","recipientType":"DESTINATION_CHAIN","refundFee":"', q.refundFee.toString(),
            '","refundTo":"', refundTo.toHexString(),
            '","refundType":"ORIGIN_CHAIN","slippageTolerance":', q.slippageBps.toString()
        );
        return abi.encodePacked(
            first,
            ',"swapType":"EXACT_INPUT","timeEstimate":', q.timeEstimate.toString(),
            ',"timeWhenInactive":"', plain(q.timeWhenInactive),
            '","timestamp":"', plain(q.timestamp),
            '","withdrawFee":"', q.withdrawFee.toString(), '"}'
        );
    }

    /// The steps of SCL_EIP6565.Verify_LE, written out here because that function is public and would need a second contract.
    function isSigned(bytes memory text, bytes32 r, bytes32 s) internal view returns (bool) {
        uint256 scalar = SCL_sha512.Swap256(uint256(s));
        if (scalar == 0 || scalar >= n) return false;
        uint256 k = SCL_EIP6565.SHA512_modq(abi.encodePacked(r, KEY, base58(sha256(text))));
        uint256[6] memory q = [KEY_X, KEY_Y, p, a, gx, gy];
        return SCL_sha512.Swap256(SCL_EIP6565.ecMulmuladd_edCompress(q, scalar, n - k)) == uint256(r);
    }

    /// Only the signs that occur in numbers and times. A quotation mark would let a caller write fields of its own.
    function plain(string calldata v) internal pure returns (string calldata) {
        bytes calldata b = bytes(v);
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            if (!((c >= "0" && c <= "9") || c == "." || c == "-" || c == ":" || c == "T" || c == "Z")) revert BadCharacter();
        }
        return v;
    }

    function base58(bytes32 h) internal pure returns (bytes memory out) {
        bytes memory abc = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
        bytes memory tmp = new bytes(76);
        uint256 v = uint256(h);
        uint256 at = 76;
        while (v != 0) {
            unchecked {
                tmp[--at] = abc[v % 58];
                v /= 58;
            }
        }
        for (uint256 i; i < 32 && h[i] == 0; ++i) tmp[--at] = "1";
        out = new bytes(76 - at);
        for (uint256 i; i < out.length; ++i) out[i] = tmp[at + i];
    }

    /// "9.992050000000" -> 9992050 (millionths of a dollar)
    function usd(string calldata v) internal pure returns (uint256 x) {
        bytes calldata b = bytes(v);
        uint256 decimals = 7; // 7 means: no point seen yet
        for (uint256 i; i < b.length && decimals != 0; ++i) {
            if (b[i] == ".") {
                if (decimals != 7) revert BadCharacter();
                decimals = 6;
            } else {
                if (b[i] < "0" || b[i] > "9") revert BadCharacter();
                x = x * 10 + uint8(b[i]) - 48;
                if (decimals != 7) --decimals;
            }
        }
        x *= 10 ** (decimals == 7 ? 6 : decimals);
    }

    /// "2026-12-22T20:13:35.047Z" -> seconds since 1970
    function time(string calldata v) internal pure returns (uint256) {
        bytes calldata b = bytes(v);
        if (b.length != 24 || b[4] != "-" || b[7] != "-" || b[10] != "T" || b[13] != ":" || b[16] != ":" || b[19] != "." || b[23] != "Z") revert BadCharacter();
        uint256 y = num(b, 0, 4);
        uint256 m = num(b, 5, 2);
        uint256 d = num(b, 8, 2);
        // Days from civil, Howard Hinnant.
        if (m <= 2) --y;
        uint256 era = y / 400;
        uint256 yoe = y - era * 400;
        uint256 doy = (153 * (m > 2 ? m - 3 : m + 9) + 2) / 5 + d - 1;
        uint256 dayNumber = era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468;
        return dayNumber * 86400 + num(b, 11, 2) * 3600 + num(b, 14, 2) * 60 + num(b, 17, 2);
    }

    function num(bytes calldata b, uint256 at, uint256 len) private pure returns (uint256 x) {
        for (uint256 i = at; i < at + len; ++i) {
            if (b[i] < "0" || b[i] > "9") revert BadCharacter();
            x = x * 10 + uint8(b[i]) - 48;
        }
    }
}
