import * as g from '../../apps/bullpen/modules/bullpen/geometry.js';
const eq=(a,b,m)=>{ if(JSON.stringify(a)!==JSON.stringify(b)) {console.log('FAIL',m,a,b); process.exitCode=1} else console.log('ok',m)};
// same 5 cases as the database dry run (zone coords)
const cases=[
 [{intended_x_min:0,intended_x_max:1,intended_y_min:0,intended_y_max:1/3,actual_x:0.6,actual_y:0.2},0,true,true],
 [{intended_x_min:0,intended_x_max:1,intended_y_min:0,intended_y_max:1/3,actual_x:0.5,actual_y:0.5},4,false,true],
 [{intended_x_min:0,intended_x_max:1,intended_y_min:-1,intended_y_max:0,actual_x:0.55,actual_y:-0.083},0,true,false],
 [{intended_x:0.5,intended_y:0.5,actual_x:0.5,actual_y:0.75},6,true,true],
];
for(const [row,miss,hit,inz] of cases){const p=g.rowToPitch({id:'x',seq:1,pitch_type:'FB',result:'Strike',...row});const m=g.missOf(p.t,p.a);eq([m.d,m.hit,g.inZone(p.a)],[miss,hit,inz],'case '+JSON.stringify(row))}
eq(g.inZone(g.rowToPitch({actual_x:1.05,actual_y:0.5}).a),true,'ball touching edge is in zone');
// cells -> stored area: bottom row of zone, full width
const a=g.areaFromCells({c:1,r:1},{c:3,r:1});
const row=g.pitchToRow({id:'i',seq:1,type:'FB',t:a,a:{x:0,y:20},velo:80,res:'S',over:false},'s');
eq([row.intended_x_min,row.intended_x_max,row.intended_y_min,row.intended_y_max],[0,1,0,0.3333],'bottom-3 stored as area');
const bury=g.pitchToRow({id:'i',seq:1,type:'CB',t:g.areaFromCells({c:1,r:0},{c:3,r:0}),a:{x:0,y:15},res:'B'},'s');
eq([bury.intended_y_min,bury.intended_y_max],[-1,0],'bury it = y -1..0');
// round trip keeps the same hit/miss
const back=g.rowToPitch(row);eq(g.missOf(back.t,{x:0,y:28}).d,g.missOf(a,{x:0,y:28}).d,'round trip miss equal');
eq([g.inToNX(-8.5),g.inToNX(8.5),g.inToNY(18),g.inToNY(42)],[0,1,0,1],'zone edges map to 0..1');
