// Local protocol fixture for integration and manual connection tests.
const { createInterface } = require("node:readline");
const input = createInterface({input: process.stdin});
input.on("line", line => {
 const {id,method,params} = JSON.parse(line);
 if(id===undefined) return;
 let result;
 switch(method){
  case "initialize":
   result={protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"Echo fixture",version:"1.0.0"}};
   break;
  case "tools/list":
   result={tools:[{name:"echo",description:"Return text unchanged",inputSchema:{type:"object",properties:{text:{type:"string"}},required:["text"]}}]};
   break;
  case "tools/call":
   result={content:[{type:"text",text:params.arguments.text}]};
   break;
  default:
   console.log(JSON.stringify({jsonrpc:"2.0",id,error:{code:-32601,message:"Unknown method"}}));
   return;
 }
 console.log(JSON.stringify({jsonrpc:"2.0",id,result}));
});
