// Requires the local iOS development app on Metro 8082 (it loads expo-sqlite,
// which Android no longer ships since R1). Isolated test database only; no
// source credentials, user rows or native stacks are printed.
const WebSocket = require('ws');
(async () => {
  const targets = await fetch('http://127.0.0.1:8082/json/list').then(r=>r.json());
  if(!targets[0])throw Error('No native development target');
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl,{origin:'http://127.0.0.1:8082'});
  const send=(id,expression)=>ws.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true}}));
  const timer=setTimeout(()=>{console.error('Native write test timed out');ws.close();process.exitCode=1;},60000);
  ws.on('error',()=>{clearTimeout(timer);console.error('Native debugger unavailable');process.exitCode=1;});
  ws.on('open',()=>send(1,`(()=>{const mods=Array.from(__r.getModules().entries());return {sqlite:mods.find(([id,m])=>(m.verboseName||String(id)).endsWith("expo-sqlite/build/index.js"))?.[0],writes:mods.find(([id,m])=>m.verboseName==='src/storage/databaseWrites.ts')?.[0]}})()`));
  ws.on('message',data=>{
    const reply=JSON.parse(data);if(!reply.id)return;
    const result=reply.result?.result?.value;
    if(reply.id===1){
      if(result?.sqlite===undefined||result?.writes===undefined){clearTimeout(timer);ws.close();console.error('Updated native modules not loaded');process.exitCode=1;return;}
      send(2,`globalThis.__nexusWriteTest=null;(async()=>{
        const sqlite=__r(${result.sqlite}),coordinate=__r(${result.writes}).coordinateDatabaseWrites;
        const name='nexus-write-test-'+Date.now()+'.db',raw=await sqlite.openDatabaseAsync(name,{useNewConnection:true});
        try{
          await raw.execAsync('CREATE TABLE writes(id INTEGER PRIMARY KEY)');
          const a=coordinate(raw),b=coordinate(raw),events=[];
          const first=a.withExclusiveTransactionAsync(async tx=>{events.push('begin');await tx.runAsync('INSERT INTO writes VALUES(1)');await new Promise(resolve=>setTimeout(resolve,250));events.push('end');});
          const second=b.runAsync('INSERT INTO writes VALUES(2)').then(()=>events.push('ui'));
          await Promise.all([first,second]);
          let rolledBack=false;try{await a.withExclusiveTransactionAsync(async tx=>{await tx.runAsync('INSERT INTO writes VALUES(3)');throw Error('test rollback');});}catch{rolledBack=true;}
          await b.runAsync('INSERT INTO writes VALUES(4)');
          const count=await raw.getFirstAsync('SELECT count(*) count FROM writes');
          return {ok:events.join(',')==='begin,end,ui'&&rolledBack&&count.count===3,events,rows:count.count,rolledBack};
        }finally{await raw.closeAsync();await sqlite.deleteDatabaseAsync(name);}
      })().then(result=>globalThis.__nexusWriteTest=result).catch(()=>globalThis.__nexusWriteTest={ok:false});'started'`);
    }else if(reply.id===2){
      setTimeout(()=>send(3,'globalThis.__nexusWriteTest'),1000);
    }else if(reply.id===3){
      if(!result){setTimeout(()=>send(3,'globalThis.__nexusWriteTest'),1000);return;}
      console.log(JSON.stringify(result));clearTimeout(timer);ws.close();if(!result.ok)process.exitCode=1;
    }
  });
})().catch(()=>{console.error('Native write test setup failed');process.exitCode=1;});
