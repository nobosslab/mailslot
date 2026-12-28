// Public facts only. Minimal synthetic replies for tests. The page never imports this file.
import { TOKEN, TRANSFER, ASSET, ZEC, FORWARDED, FACTORY } from './records.mjs';

export function sample(b) {
  const {attempt:a} = b;
  const shop = b.amount==='2000000000000000000';
  const hex=n=>'0x'+n.toString(16);
  const number=sent=>hex(shop?(sent?141884854:141884804):(sent?141262068:141262038));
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
    return {...base,status:'0x1',logs,gasUsed:shop?hex(forward?642122:46803):forward?'0x74d01':'0x21b24',effectiveGasPrice:hex(shop&&!forward?100000000:50000000),
      from:forward?b.gas:a.payer,to:forward?FACTORY:TOKEN.USDT};
  };
  const quoteRequest = {dry:false,swapType:'EXACT_INPUT',originAsset:ASSET.USDT,destinationAsset:ZEC,recipient:b.ua,refundTo:b.slot,amount:b.amount};
  const quote = {amountIn:b.amount,amountOut:a.quoted,minAmountOut:a.minimum,depositAddress:a.deposit};
  const status = {status:'SUCCESS',quoteResponse:{quoteRequest,quote},swapDetails:{amountOut:shop?'219116':'999362',depositedAmount:b.amount,amountIn:b.amount,refundedAmount:'0',
    originChainTxHashes:[{hash:b.hash}],destinationChainTxHashes:[{hash:b.zcash}]}};
  const zec = {data:{txid:b.zcash,blockHeight:'3711310',blockHash:b.zcashBlockHash,blockTime:'1798135834',isCanonical:true,
    status:'confirmed',confirmations:5,hasIronwood:true,ironwoodActions:1,valueBalanceZat:'-1006362',valueBalanceIronwoodZat:'-1006362'}};
  const facts={chain:'0x38',slot:b.slot,paid:mined(false),sent:mined(true),status,zec};
  if(shop) {
    quoteRequest.recipient='u1example';
    quote.withdrawFee='32000';
    Object.assign(status.swapDetails,{withdrawFee:'32000',nearTxHashes:[b.near]});
    zec.data.feeZat='10000';
    facts.bridge={transfers:[{
      origin_chain:'Near',destination_chain:'Zcash',sender:'near:intents.near',token_id:'near:zec.omft.near',
      recipient:'zcash:u1example',status:'Settled',amount:'251116',fee:'0',native_fee:'0',
      msg:JSON.stringify({MaxGasFee:'22000'}),initialised:{transaction_hash:b.near},
      verified:{transaction_hash:b.verification},utxo_winning_tx_hash:b.zcash,
      finalised:{transaction_hash:b.zcash,details:{block_hash:b.zcashBlockHash,block_height:3722526}},
      utxo_meta:{chain:'Zcash',pending_sign_id:b.zcash,protocol_fee:'0',relayer_fee:'10000'},
    }]};
    facts.first={number:number(false),hash:b.paidBlockHash,timestamp:hex(1798416116)};
    facts.last={number:number(true),hash:b.forwardBlockHash,timestamp:hex(1798416138)};
    Object.assign(zec.data,{blockTime:'1798416224',blockHeight:'3722526',
      valueBalanceZat:'-231116',valueBalanceIronwoodZat:'-231116'});
  }
  return facts;
}
