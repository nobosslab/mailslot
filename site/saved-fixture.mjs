// Public facts only. Minimal synthetic replies for tests. The page never imports this file.
import { TOKEN, TRANSFER, ASSET, ZEC, FORWARDED, FACTORY } from './records.mjs';

export function sample(b) {
  const {attempt:a} = b;
  const word = n => BigInt(n).toString(16).padStart(64,'0');
  const topic = n => '0x'+word(n);
  const mined = (forward) => {
    const transactionHash = forward?b.hash:a.paidHash;
    const blockNumber = forward?'0x86b7cf4':'0x86b7cd6';
    const blockHash = forward?b.forwardBlockHash:b.paidBlockHash;
    const base = {transactionHash,transactionIndex:'0x3',blockHash,blockNumber};
    const log = (address,topics,data,logIndex)=>({...base,logIndex,removed:false,address,topics,data});
    const from = forward?b.slot:a.payer, to = forward?a.deposit:b.slot;
    const logs = [log(TOKEN.USDT,[TRANSFER,topic(from),topic(to)],topic('8091354190617729032'),'0x1')];
    if (forward) logs.push(log(b.slot,[FORWARDED,topic(TOKEN.USDT),topic(a.deposit)],
      topic('8091354190617729032')+word(1000523)+word(980512),'0x2'));
    return {...base,status:'0x1',logs,gasUsed:forward?'0x74d01':'0x21b24',effectiveGasPrice:'0x2faf080',
      from:forward?b.gas:a.payer,to:forward?FACTORY:TOKEN.USDT};
  };
  const quoteRequest = {dry:false,swapType:'EXACT_INPUT',originAsset:ASSET.USDT,destinationAsset:ZEC,recipient:b.ua,refundTo:b.slot,amount:b.amount};
  const quote = {amountIn:b.amount,amountOut:'1000523',minAmountOut:'980512',depositAddress:a.deposit};
  const status = {status:'SUCCESS',quoteResponse:{quoteRequest,quote},swapDetails:{amountOut:'999362',depositedAmount:b.amount,
    originChainTxHashes:[{hash:b.hash}],destinationChainTxHashes:[{hash:b.zcash}]}};
  const zec = {data:{txid:b.zcash,blockHeight:'3711310',blockHash:b.zcashBlockHash,blockTime:'1798135834',isCanonical:true,
    status:'confirmed',confirmations:5,hasIronwood:true,ironwoodActions:1,valueBalanceZat:'-1006362',valueBalanceIronwoodZat:'-1006362'}};
  return {chain:'0x38',slot:b.slot,paid:mined(false),sent:mined(true),status,zec};
}
