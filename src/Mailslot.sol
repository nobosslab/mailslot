// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {LibClone} from "solady/utils/LibClone.sol";
import {LibString} from "solady/utils/LibString.sol";
import {SafeTransferLib} from "solady/utils/SafeTransferLib.sol";
import {OneClickQuote, Quote} from "./OneClickQuote.sol";

/// @notice An address on BNB Chain whose money can only leave as ZEC to one shielded Zcash address.
/// Anyone can pay in with a plain transfer, also before this contract exists. Anyone can forward the money.
/// Nobody has to be trusted with it: the contract pays only to a deposit address that NEAR Intents' 1Click service
/// has signed for, in a fresh quote that names this slot's Zcash address and gives a fair price.
contract Mailslot {
    using SafeTransferLib for address;

    address internal constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address internal constant USDC = 0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d;
    uint256 internal constant MAX_AGE = 15 minutes;
    /// ZEC can move several percent in minutes, so up to 3 percent. Zero would make most swaps fail and park the money.
    uint256 internal constant MIN_SLIPPAGE_BPS = 30;
    uint256 internal constant MAX_SLIPPAGE_BPS = 300;
    /// What arrives plus the payout fee 1Click signs must be worth at least 98.5 percent of what is paid in.
    uint256 internal constant MIN_VALUE_BPS = 9850;
    /// 1Click signs the request's deadline plus 3 days. A failed swap is held until then, so at most 3 hours more.
    uint256 internal constant MAX_HOLD = 3 days + 3 hours;
    /// A refund may cost at most 2 percent.
    uint256 internal constant MAX_REFUND_FEE_BPS = 200;

    mapping(address depositAddress => bool) public used;
    /// Number of signed rescues so far, so that none can be repeated.
    uint256 public rescues;

    event Forwarded(address indexed token, uint256 amount, address indexed depositAddress, uint256 zatoshi, uint256 minZatoshi);

    event Rescued(address indexed token, address indexed to);

    error NotSigned();
    error Stale();
    error BadPrice();
    error BadAmount();
    error AlreadyUsed();
    error UnknownToken();
    error NotBackup();

    receive() external payable {}

    /// The Zcash address and the backup are part of the contract's own address and can never change.
    function settings() public view returns (string memory zcashAddress, address backup) {
        return abi.decode(LibClone.argsOnClone(address(this)), (string, address));
    }

    /// @param token USDT, USDC or zero for BNB
    function forward(address token, Quote calldata q) external {
        (string memory zcashAddress,) = settings();
        uint256 signedAt = OneClickQuote.time(q.timestamp);
        if (signedAt + MAX_AGE < block.timestamp || signedAt > block.timestamp + MAX_AGE) revert Stale();
        uint256 deadline = OneClickQuote.time(q.deadline);
        if (deadline < block.timestamp + MAX_AGE || deadline > signedAt + MAX_HOLD) revert Stale();
        if (q.slippageBps < MIN_SLIPPAGE_BPS || q.slippageBps > MAX_SLIPPAGE_BPS) revert BadPrice();
        // All values are signed by 1Click. The rule also caps partner fees, which the signature does not cover.
        if (q.amountOut == 0) revert BadPrice();
        uint256 outUsd = OneClickQuote.usd(q.amountOutUsd);
        uint256 feeUsd = q.withdrawFee * outUsd / q.amountOut;
        if (outUsd + feeUsd < OneClickQuote.usd(q.amountInUsd) * MIN_VALUE_BPS / 10_000) revert BadPrice();
        // The whole balance at once: the value rule then applies once, and nobody can grind the money down in portions.
        uint256 balance = token == address(0) ? address(this).balance : token.balanceOf(address(this));
        if (q.amount == 0 || q.amount != balance) revert BadAmount();
        if (q.refundFee > q.amount * MAX_REFUND_FEE_BPS / 10_000) revert BadAmount();
        if (used[q.depositAddress]) revert AlreadyUsed();
        used[q.depositAddress] = true;
        if (!OneClickQuote.isSigned(OneClickQuote.json(q, asset(token), address(this), zcashAddress), q.r, q.s)) revert NotSigned();

        if (token == address(0)) q.depositAddress.safeTransferETH(q.amount);
        else token.safeTransfer(q.depositAddress, q.amount);
        emit Forwarded(token, q.amount, q.depositAddress, q.amountOut, q.minAmountOut);
    }

    /// The way out: for tokens 1Click does not take, or if the service ever disappears.
    /// Only the backup key chosen at the start can do this. Here it is a BNB Chain wallet.
    function rescue(address token, address to) external {
        (, address backup) = settings();
        if (msg.sender != backup) revert NotBackup();
        release(token, to);
    }

    /// The same for a backup key that lives in a Zcash wallet. The wallet signs rescueText as an ordinary message with the
    /// key of a transparent address, anybody may send the signature here.
    /// Zcash wallets give v as 31 to 34 for compressed keys. Both forms are accepted.
    function rescueSigned(address token, address to, uint8 v, bytes32 r, bytes32 s) external {
        (, address backup) = settings();
        if (v >= 31 && v <= 34) v -= 4;
        bytes memory text = bytes(rescueText(token, to));
        bytes32 digest = sha256(abi.encodePacked(sha256(abi.encodePacked("\x16Zcash Signed Message:\n", uint8(text.length), text))));
        // Solidity gives zero for a broken signature, and zero is also "no backup".
        if (backup == address(0) || ecrecover(digest, v, r, s) != backup) revert NotBackup();
        ++rescues;
        release(token, to);
    }

    function rescueText(address token, address to) public view returns (string memory) {
        return string.concat(
            "Mailslot ", LibString.toHexString(address(this)), " on chain ", LibString.toString(block.chainid), ": send all ", token == address(0) ? "BNB" : LibString.toHexString(token),
            " to ", LibString.toHexString(to), ". Rescue ", LibString.toString(rescues + 1)
        );
    }

    function release(address token, address to) private {
        emit Rescued(token, to);
        if (token == address(0)) to.safeTransferAllETH();
        else token.safeTransferAll(to);
    }

    function asset(address token) public pure returns (string memory) {
        if (token == USDT) return "nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near";
        if (token == USDC) return "nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near";
        if (token == address(0)) return "nep141:bnb.omdep.near";
        revert UnknownToken();
    }
}

/// @notice Tells you the slot of a Zcash address and creates it. The address is the same whoever creates it and whenever.
contract MailslotFactory {
    address public immutable implementation = address(new Mailslot());

    event Opened(address indexed slot, address indexed backup, string zcashAddress);

    error NotShielded();

    function slotOf(string calldata zcashAddress, address backup) public view returns (address) {
        return LibClone.predictDeterministicAddress(implementation, args(zcashAddress, backup), 0, address(this));
    }

    function open(string calldata zcashAddress, address backup) public returns (address slot) {
        slot = slotOf(zcashAddress, backup);
        if (slot.code.length != 0) return slot;
        LibClone.cloneDeterministic(implementation, args(zcashAddress, backup), 0);
        emit Opened(slot, backup, zcashAddress);
    }

    /// First payment: create the slot and forward in one go.
    function openAndForward(string calldata zcashAddress, address backup, address token, Quote calldata q) external returns (address slot) {
        slot = open(zcashAddress, backup);
        Mailslot(payable(slot)).forward(token, q);
    }

    /// Only unified addresses, u1..., in lower case letters and digits, so that nothing can break the signed text.
    function args(string calldata zcashAddress, address backup) internal pure returns (bytes memory) {
        bytes calldata b = bytes(zcashAddress);
        if (b.length < 100 || b[0] != "u" || b[1] != "1") revert NotShielded();
        for (uint256 i; i < b.length; ++i) {
            if (!((b[i] >= "0" && b[i] <= "9") || (b[i] >= "a" && b[i] <= "z"))) revert NotShielded();
        }
        return abi.encode(zcashAddress, backup);
    }
}
