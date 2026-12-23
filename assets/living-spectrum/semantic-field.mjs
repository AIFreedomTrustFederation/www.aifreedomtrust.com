export const TAU=2*Math.PI;
export const phi=(1+Math.sqrt(5))/2;
export const programs=[
["Aetherion","Toroidal semantic fields"],["Mysterion","Flower of Life"],["AIFT-OS","Polyhedral relationships"],["BookSmith","Golden spirals"],["CircleUnchain","Circular lattices"],["Biozoe","Phyllotaxis"],["Monolithic0de","Crystalline symmetry"],["Qrypt","Nested lattices"],["FIAM","Vesica piscis"],["DreamWeaver","Complex fractals"],["Genesis Experiment","Recursive branching"]];
export function torus(u,v,r,R=1){return [(R+r*Math.cos(v))*Math.cos(u),(R+r*Math.cos(v))*Math.sin(u),r*Math.sin(v)]}
export function coherence(phases){return phases.length?Math.hypot(phases.reduce((s,p)=>s+Math.cos(p),0),phases.reduce((s,p)=>s+Math.sin(p),0))/phases.length:0}
export function escape(x,y,max=24){let a=0,b=0,i=0;while(i<max&&a*a+b*b<=4){[a,b]=[a*a-b*b+x,2*a*b+y];i++}return i/max}
export function density(u,v,r,phase,mode){const x=6*u/TAU,y=6*v/TAU;const a=Math.cos(TAU*x),b=Math.cos(TAU*y),c=Math.cos(TAU*(x+y));const flower=Math.exp(-8*Math.min((a-.5)**2,(b-.5)**2,(c-.5)**2));const spiral=Math.pow(.5+.5*Math.cos(5*u-8*v+phase+Math.log(1+r)*8),8);const fractal=escape(-.6+.9*Math.cos(u+phase)*r,.9*Math.sin(v)*r);const crystal=Math.pow(Math.abs(a*b*c),.5);return mode==="flower"?flower:mode==="spiral"?spiral:mode==="fractal"?fractal:mode==="crystal"?crystal:(flower+spiral+fractal+crystal)/4}
export function spectrum(v,phase,overlap){const t=Math.sin(v+phase),k=Math.abs(t),base=t>0?[29,78,216]:[153,27,27],green=[4,120,87],white=Math.min(1,.65*Math.pow(Math.abs(Math.cos(v)),16)+.35*overlap+.7*Math.pow(Math.max(0,t),12)),dark=Math.pow(Math.max(0,-t),12);return base.map((n,i)=>Math.round((green[i]*(1-k)+n*k)*(1-white)*(1-dark)+255*white*(1-dark)))}
