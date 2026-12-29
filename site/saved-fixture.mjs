// Public facts only. Minimal synthetic replies for tests. The page never imports this file.
import { TOKEN, TRANSFER, ASSET, ZEC, FORWARDED, FACTORY } from './records.mjs';

export function sample(b) {
  const {attempt:a} = b;
  const auto = b.amount==='5000000000000000000';
  const shop = auto || b.amount==='2000000000000000000';
  const hex=n=>'0x'+n.toString(16);
  const number=sent=>hex(b.uaSha256?(sent?b.sentBlock:b.paidBlock):auto?(sent?142074480:142074448):shop?(sent?141884854:141884804):(sent?141262068:141262038));
  const word = n => BigInt(n).toString(16).padStart(64,'0');
  const topic = n => '0x'+word(n);
  const mined = (forward) => {
    const transactionHash = forward?b.hash:a.paidHash;
    const blockNumber = number(forward);
    const blockHash = forward?b.forwardBlockHash:b.paidBlockHash;
    const base = {transactionHash,transactionIndex:'0x3',blockHash,blockNumber};
    const log = (address,topics,data,logIndex)=>({...base,logIndex,removed:false,address,topics,data});
    const from = forward?b.slot:a.payer, to = forward?a.deposit:b.slot;
    const logs = [log(TOKEN.USDT,[TRANSFER,topic(from),topic(to)],topic(b.amount),'0x1')];
    if (forward) logs.push(log(b.slot,[FORWARDED,topic(TOKEN.USDT),topic(a.deposit)],
      topic(b.amount)+word(a.quoted)+word(a.minimum),'0x2'));
    return {...base,status:'0x1',logs,gasUsed:shop?hex(forward?(auto?637153:642122):46803):forward?'0x74d01':'0x21b24',effectiveGasPrice:hex(auto||(shop&&!forward)?100000000:50000000),
      from:forward?b.gas:a.payer,to:forward?FACTORY:TOKEN.USDT};
  };
  const quoteRequest = {dry:false,swapType:'EXACT_INPUT',originAsset:ASSET.USDT,destinationAsset:ZEC,recipient:b.ua,refundTo:b.slot,amount:b.amount};
  const quote = {amountIn:b.amount,amountOut:a.quoted,minAmountOut:a.minimum,depositAddress:a.deposit};
  const status = {status:'SUCCESS',quoteResponse:{quoteRequest,quote},swapDetails:{amountOut:auto?'573447':shop?'219116':'999362',depositedAmount:b.amount,amountIn:b.amount,refundedAmount:'0',
    originChainTxHashes:[{hash:b.hash}],destinationChainTxHashes:[{hash:b.zcash}]}};
  const zec = {data:{txid:b.zcash,blockHeight:'3711310',blockHash:b.zcashBlockHash,blockTime:'1798135834',isCanonical:true,
    status:'confirmed',confirmations:5,hasIronwood:true,ironwoodActions:1,valueBalanceZat:'-1006362',valueBalanceIronwoodZat:'-1006362'}};
  const facts={chain:'0x38',slot:b.slot,paid:mined(false),sent:mined(true),status,zec};
  if(shop) {
    quote.withdrawFee='32000';
    Object.assign(status.swapDetails,{withdrawFee:'32000',nearTxHashes:[b.near]});
    zec.data.feeZat=auto?'15000':'10000';
    facts.bridge={transfers:[{
      origin_chain:'Near',destination_chain:'Zcash',sender:'near:intents.near',token_id:'near:zec.omft.near',
      recipient:'zcash:'+b.ua,status:'Settled',amount:auto?'605447':'251116',fee:'0',native_fee:'0',
      msg:JSON.stringify({MaxGasFee:'22000'}),initialised:{transaction_hash:b.near},
      verified:{transaction_hash:b.verification},utxo_winning_tx_hash:b.zcash,
      finalised:{transaction_hash:b.zcash,details:{block_hash:b.zcashBlockHash,block_height:auto?3725944:3722526}},
      utxo_meta:{chain:'Zcash',pending_sign_id:b.zcash,protocol_fee:'0',relayer_fee:'10000'},
    }]};
    facts.first={number:number(false),hash:b.paidBlockHash,timestamp:hex(auto?1798501632:1798416116)};
    facts.last={number:number(true),hash:b.forwardBlockHash,timestamp:hex(auto?1798501647:1798416138)};
    Object.assign(zec.data,auto?{blockTime:'1798501743',blockHeight:'3725944',
      valueBalanceZat:'-580447',valueBalanceIronwoodZat:'-580447'}:{blockTime:'1798416224',blockHeight:'3722526',
      valueBalanceZat:'-231116',valueBalanceIronwoodZat:'-231116'});
  }
  if(b.uaSha256) {
    Object.assign(facts.paid,{gasUsed:hex(b.paidGas),effectiveGasPrice:hex(b.paidPrice)});
    Object.assign(facts.sent,{gasUsed:hex(b.sentGas),effectiveGasPrice:hex(b.sentPrice)});
    facts.first.timestamp=hex(b.paidAt);
    facts.last.timestamp=hex(b.sentAt);
    facts.status.swapDetails.amountOut=b.outcome;
    const withdrawal=facts.bridge.transfers[0];
    withdrawal.amount=b.gross;
    withdrawal.finalised.details.block_height=b.zecHeight;
    Object.assign(zec.data,{blockTime:String(b.zecAt),blockHeight:String(b.zecHeight),feeZat:b.network,
      valueBalanceZat:'-'+b.pool,valueBalanceIronwoodZat:'-'+b.pool});
  }
  return facts;
}
