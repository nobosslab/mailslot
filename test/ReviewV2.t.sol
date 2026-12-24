// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console} from "forge-std/Test.sol";
import {LibString} from "solady/utils/LibString.sol";
import {MockERC20, Lib} from "./Mailslot.t.sol";
import {Mailslot, MailslotFactory} from "../src/Mailslot.sol";
import {Quote} from "../src/OneClickQuote.sol";

/// Pretends to be a 1Click deposit address that calls back into the slot when it is paid.
contract Reenter {
    Mailslot slot;
    Quote q;
    bool entered;
    bytes4 public forwardAgain;
    bytes4 public rescueToo;

    function arm(Mailslot s, Quote memory quote) external { slot = s; q = quote; }

    receive() external payable {
        if (entered) return;
        entered = true;
        // Give the money back so that the slot's balance matches the quote again, then try to spend the same quote twice.
        (bool ok,) = address(slot).call{value: msg.value}("");
        require(ok);
        try slot.forward(address(0), q) { forwardAgain = 0xffffffff; } catch (bytes memory e) { forwardAgain = bytes4(e); }
        try slot.rescue(address(0), address(this)) { rescueToo = 0xffffffff; } catch (bytes memory e) { rescueToo = bytes4(e); }
    }
}

/// Second review of v2, Dec 24. Offline tests use the real signed quotes in test/quotes.json.
abstract contract ReviewV2Base is Test {
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant USDC = 0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d;
    address constant BACKUP = address(0xBAC0);
    MailslotFactory f = MailslotFactory(0xFaCade0000000000000000000000000000000001);
    Lib lib;
    string ua;
    address slot;

    function start() internal {
        lib = new Lib();
        deployCodeTo("Mailslot.sol:MailslotFactory", address(f));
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

    function fund(address s, address token, uint256 amount) internal {
        if (token == address(0)) vm.deal(s, amount);
        else deal(token, s, amount);
    }

    function bal(address token, address who) internal view returns (uint256) {
        return token == address(0) ? who.balance : MockERC20(token).balanceOf(who);
    }

    function ready(string memory k, address token) internal returns (Quote memory q) {
        q = load(k);
        vm.warp(lib.time(q.timestamp) + 20);
        fund(slot, token, q.amount);
        f.open(ua, BACKUP);
    }

    function refused(address s, address token, Quote memory q, bytes4 why) internal {
        uint256 before = bal(token, s);
        vm.expectRevert(why);
        Mailslot(payable(s)).forward(token, q);
        assertEq(bal(token, s), before, "money stays");
    }

    /// millionths -> "9.842120"
    function dollars(uint256 m) internal pure returns (string memory) {
        string memory frac = LibString.toString(m % 1e6);
        while (bytes(frac).length < 6) frac = string.concat("0", frac);
        return string.concat(LibString.toString(m / 1e6), ".", frac);
    }

}

contract ReviewV2Test is ReviewV2Base {
    function setUp() public {
        start();
        vm.etch(USDT, address(new MockERC20()).code);
        vm.etch(USDC, address(new MockERC20()).code);
    }

    // ---------------------------------------------------------------- where the money can go

    /// A real quote made for this u1 cannot be spent by a slot with the same u1 and another backup (an attacker's slot, whose
    /// refunds would go to the attacker), and the other way round: refundTo is the slot itself and is in the signed text.
    function test_quote_for_same_u1_other_backup_refused() public {
        Quote memory q = ready("usdt", USDT);
        address theirs = f.open(ua, address(0xBEEF));
        assertTrue(theirs != slot);
        fund(theirs, USDT, q.amount);
        refused(theirs, USDT, q, Mailslot.NotSigned.selector);
        // And the quote still works where it was made for.
        Mailslot(payable(slot)).forward(USDT, q);
        assertEq(bal(USDT, q.depositAddress), q.amount);
    }

    /// A BNB quote cannot move USDT of the same size and vice versa: originAsset is written by the contract from `token`.
    function test_quote_for_other_coin_refused() public {
        Quote memory q = ready("bnb", address(0));
        fund(slot, USDT, q.amount);
        refused(slot, USDT, q, Mailslot.NotSigned.selector);
        refused(slot, USDC, q, Mailslot.BadAmount.selector); // no USDC there
        fund(slot, USDC, q.amount);
        refused(slot, USDC, q, Mailslot.NotSigned.selector);
    }

    /// The only callee is the signed deposit address. Even if it called back, `used` is already set and rescue is the backup's.
    function test_reentry_from_deposit_address() public {
        Quote memory q = ready("bnb", address(0));
        Reenter r = new Reenter();
        vm.etch(q.depositAddress, address(r).code);
        Reenter(payable(q.depositAddress)).arm(Mailslot(payable(slot)), q);
        Mailslot(payable(slot)).forward(address(0), q);
        assertEq(Reenter(payable(q.depositAddress)).forwardAgain(), Mailslot.AlreadyUsed.selector);
        assertEq(Reenter(payable(q.depositAddress)).rescueToo(), Mailslot.NotBackup.selector);
        assertEq(slot.balance, q.amount, "only what it gave back");
    }

    // ---------------------------------------------------------------- the price rule

    /// The rule compares 1Click's own two dollar figures. For each real quote: the lowest amountOutUsd the rule still lets
    /// through (it then fails only on the signature), and one millionth less is BadPrice. The gap is what an unsigned partner
    /// fee (appFees) chosen by whoever asks for the quote can take, once per balance.
    function test_price_rule_headroom_on_real_quotes() public {
        string[4] memory ks = ["usdt", "usdt3", "usdc", "bnb"];
        address[4] memory ts = [USDT, USDT, USDC, address(0)];
        for (uint256 i; i < 4; ++i) {
            Quote memory q = ready(ks[i], ts[i]);
            uint256 inUsd = lib.usd(q.amountInUsd);
            uint256 outUsd = lib.usd(q.amountOutUsd);
            uint256 target = inUsd * 9850 / 10_000;
            uint256 low = target * q.amountOut / (q.amountOut + q.withdrawFee);
            while (low + q.withdrawFee * low / q.amountOut >= target) --low;
            while (low + q.withdrawFee * low / q.amountOut < target) ++low;
            // gross = what 1Click values the output at before its payout fee; an app fee takes a share of it
            uint256 gross = outUsd + q.withdrawFee * outUsd / q.amountOut;
            uint256 skimBps = (gross - target) * 10_000 / gross;
            console.log(ks[i], "in (micro USD)", inUsd);
            console.log("  out signed / lowest accepted", outUsd, low);
            console.log("  share an unsigned app fee could take, bps", skimBps);
            assertLt(skimBps, 250);
            Quote memory bent = q;
            bent.amountOutUsd = dollars(low);
            refused(slot, ts[i], bent, Mailslot.NotSigned.selector);
            bent.amountOutUsd = dollars(low - 1);
            refused(slot, ts[i], bent, Mailslot.BadPrice.selector);
        }
    }

    /// The payout fee counts as value delivered, so the rule does not bound it as a share. A 0.30 USD balance that
    /// arrives as 0.08 USD of ZEC passes the price rule (here it then fails only on the signature). Anybody may forward at
    /// any moment, so a stranger can make every small payment pay its own 0.22 USD fee.
    function test_small_sum_fee_not_bounded() public {
        Quote memory q = ready("usdt3", USDT);
        q.amountInUsd = "0.300000";
        q.amountOut = 11_400; // 0.000114 ZEC
        q.amountOutUsd = "0.080000";
        q.withdrawFee = 32_000; // 0.00032 ZEC, about 0.22 USD
        refused(slot, USDT, q, Mailslot.NotSigned.selector);
    }

    // ---------------------------------------------------------------- time

    /// The upper bound on the deadline holds (v2), the lower bound does not: 1Click's signed deadline is the request's plus
    /// 3 days, and the contract only wants it 15 minutes ahead. So a request deadline almost 3 days in the past passes the
    /// time checks; whether 1Click issues such a quote was not tried. A deadline a minute ahead certainly passes.
    function test_deadline_lower_bound_is_three_days_loose() public {
        Quote memory q = ready("usdt", USDT); // signed 2026-12-22T20:16:29, now 20:16:49
        q.deadline = "2026-12-22T20:32:00.000Z"; // = a request deadline of Dec 19, 20:32
        refused(slot, USDT, q, Mailslot.NotSigned.selector);
        q.deadline = "2026-12-22T20:31:00.000Z";
        refused(slot, USDT, q, Mailslot.Stale.selector);
    }

    // ---------------------------------------------------------------- money arriving at the wrong moment

    /// One wei sent between quote and forward makes the forward fail; nothing is lost, the money stays for the next quote,
    /// and the backup can still take everything, dust included.
    function test_dust_between_quote_and_forward() public {
        Quote memory q = ready("usdt", USDT);
        vm.prank(address(0xD057));
        deal(USDT, slot, q.amount + 1);
        refused(slot, USDT, q, Mailslot.BadAmount.selector);
        vm.prank(BACKUP);
        Mailslot(payable(slot)).rescue(USDT, BACKUP);
        assertEq(bal(USDT, BACKUP), q.amount + 1);
    }

}

/// Reads BNB Chain into a local fork and sends nothing. Runs only with BSC_RPC_URL set, otherwise skipped.
contract ReviewV2ForkTest is ReviewV2Base {
    // Mainnet, v2 (README.md, site/app.js)
    MailslotFactory constant LIVE = MailslotFactory(0xca1129D38742FA3c7fCa4A8eF8D69bE74BeA05b7);
    address constant LIVE_IMPL = 0x0678bcd89Fe14537CCC18648B70a780AfC5499D7;
    address constant DEPLOYER = 0xE60BE24Bfc3f66ff390260506792F7A8Ce2E3347;
    bool forked;

    function setUp() public {
        string memory rpc = vm.envOr("BSC_RPC_URL", string(""));
        if (bytes(rpc).length == 0) return;
        vm.createSelectFork(rpc);
        forked = true;
        start();
    }


    function skipWithoutFork() internal {
        if (!forked) vm.skip(true);
    }

    /// The slot address as a page can compute it without trusting an RPC: CREATE2 over Solady's clone with immutable args.
    function create2(address factory, address impl, string memory zcash, address backup) internal pure returns (address) {
        bytes memory args = abi.encode(zcash, backup);
        bytes memory init = abi.encodePacked(
            hex"61", uint16(0x2d + args.length), hex"3d81600a3d39f3363d3d373d3d3d363d73", impl, hex"5af43d82803e903d91602b57fd5bf3", args
        );
        return address(uint160(uint256(keccak256(abi.encodePacked(hex"ff", factory, bytes32(0), keccak256(init))))));
    }

    /// The live v2 factory gives the slots the README names; the independent formula gives the same; the code at a live slot
    /// is exactly the clone with that u1 and backup; settings() reads them back.
    function test_fork_live_slots_and_page_formula() public {
        skipWithoutFork();
        assertEq(LIVE.implementation(), LIVE_IMPL);
        string memory u2 = "u1hlexptzsy8fuc73hhr9ynn059gyjjcjfyd72wqpjk5vnkmpnr6r95e4uuem4d7kvf8f0xvh09csq2cpmrmq5j746ky7qzdj4hsa6sm99"; // zcash/slot2.txt, public in the calldata of the v2 forward
        address s2 = LIVE.slotOf(u2, DEPLOYER);
        assertEq(s2, 0x891D16318857511FD17EB89D64b08864154cEc72);
        assertEq(create2(address(LIVE), LIVE_IMPL, u2, DEPLOYER), s2);
        string memory u4 = "u17qjvajj92xxqpysr5z0prngalesetqe9mw8yc8zgphsxc3fulmemqqtndw337cuwdckuke8gtpwj6pz8lsrjymmywjvwtwvlguwkm2f850k5r77xjlm74vegmmv6mdasqgdmvcv0jx93u7mc4sngy04787z067f86h99sqhhyc4z7ztf";
        address b4 = 0x1342bb5C65DeC9585db87cc9571cc8b3E6dBb9D6;
        assertEq(LIVE.slotOf(u4, b4), 0x228Ad8306884C4fE019DcAb68827F283B8909672);
        assertEq(create2(address(LIVE), LIVE_IMPL, u4, b4), 0x228Ad8306884C4fE019DcAb68827F283B8909672);
        bytes memory runtime = abi.encodePacked(hex"363d3d373d3d3d363d73", LIVE_IMPL, hex"5af43d82803e903d91602b57fd5bf3", abi.encode(u2, DEPLOYER));
        assertEq(s2.code, runtime);
        (string memory z, address b) = Mailslot(payable(s2)).settings();
        assertEq(z, u2);
        assertEq(b, DEPLOYER);
        // Upper case or a t-address never gets a slot, so a page that lowercases cannot point at a different one.
        vm.expectRevert(MailslotFactory.NotShielded.selector);
        LIVE.slotOf(LibString.upper(u2), DEPLOYER);
    }

    /// The implementation bytecode on BNB Chain, put behind a local factory so the real quotes verify, with the real USDT and
    /// USDC contracts of BNB Chain (not mocks): 18 decimals, and the deposit address receives exactly the signed amount.
    function test_fork_chain_bytecode_real_tokens() public {
        skipWithoutFork();
        assertEq(keccak256(LIVE_IMPL.code), keccak256(f.implementation().code), "local build = chain");
        vm.etch(f.implementation(), LIVE_IMPL.code);
        (bool ok, bytes memory d) = USDT.staticcall(abi.encodeWithSignature("decimals()"));
        assertTrue(ok);
        assertEq(abi.decode(d, (uint8)), 18);
        (ok, d) = USDC.staticcall(abi.encodeWithSignature("decimals()"));
        assertTrue(ok);
        assertEq(abi.decode(d, (uint8)), 18);
        // USDC on BNB Chain is an upgradeable proxy: its admin could change transfer rules later.
        bytes32 impl = vm.load(USDC, 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc);
        console.log("USDC proxy implementation", address(uint160(uint256(impl))));
        string[3] memory ks = ["usdt", "usdc", "bnb"];
        address[3] memory ts = [USDT, USDC, address(0)];
        for (uint256 i; i < 3; ++i) {
            Quote memory q = load(ks[i]);
            vm.warp(lib.time(q.timestamp) + 20);
            fund(slot, ts[i], q.amount);
            uint256 before = bal(ts[i], q.depositAddress);
            f.openAndForward(ua, BACKUP, ts[i], q);
            assertEq(bal(ts[i], q.depositAddress) - before, q.amount, "exact amount arrives");
            assertEq(bal(ts[i], slot), 0);
        }
        // The way out with the real USDC: the backup takes all.
        deal(USDC, slot, 5e18);
        vm.prank(BACKUP);
        Mailslot(payable(slot)).rescue(USDC, address(0x5AFE));
        assertEq(bal(USDC, address(0x5AFE)), 5e18);
    }
}
