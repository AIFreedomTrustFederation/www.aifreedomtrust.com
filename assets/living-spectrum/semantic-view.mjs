import {TAU,torus,density,spectrum,programs} from './semantic-field.mjs';
const $=id=>document.getElementById(id),canvas=$('field'),ctx=canvas.getContext('2d');
for(const [name,geometry] of programs){const li=document.createElement('li');li.textContent=name+' — '+geometry;$('programs').append(li)}
function render(){if(!ctx)return;const p=+$('phase').value,a=+$('az').value,b=+$('incl').value,L=+$('layers').value,mode=$('mode').value;for(const [id,v] of [['pv',p+'°'],['av',a+'°'],['iv',b+'°'],['lv',L]])$(id).textContent=v;const ph=p*TAU/360,az=a*TAU/360,el=b*TAU/360;
function project([x,y,z]){const X=x*Math.cos(az)-y*Math.sin(az),Y=x*Math.sin(az)+y*Math.cos(az);return [360+210*X,310-210*(z*Math.cos(el)-Y*Math.sin(el)),Y*Math.cos(el)+z*Math.sin(el)]}
ctx.fillStyle='#000';ctx.fillRect(0,0,720,620);const points=[];
for(let l=0;l<L;l++)for(let i=0;i<96;i++)for(let j=0;j<48;j++){const u=i*TAU/96,v=j*TAU/48,r=.12+.42*(l+1)/L,d=density(u,v,r,ph,mode);if(d<.12)continue;points.push({q:project(torus(u,v,r)),d,col:spectrum(v,ph,d)})}
points.sort((a,b)=>a.q[2]-b.q[2]);for(const {q,d,col} of points){ctx.fillStyle='rgba('+col.join(',')+','+(.2+.65*d)+')';ctx.beginPath();ctx.arc(q[0],q[1],1.2+3*d,0,TAU);ctx.fill()}
function branch(x,y,z,len,angle,depth,sign){const next=[x+len*Math.sin(angle),y+len*.18*Math.cos(angle),z+sign*len*Math.cos(angle)],a=project([x,y,z]),b=project(next);ctx.strokeStyle=sign>0?'#34d399':'#991b1b';ctx.lineWidth=depth+1;ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();if(depth)for(const k of [-.55,.55])branch(...next,len*.68,angle+k,depth-1,sign)}
branch(0,0,0,.38,0,5,1);branch(0,0,0,.29,0,4,-1);const glow=ctx.createRadialGradient(360,310,0,360,310,30);glow.addColorStop(0,'white');glow.addColorStop(.25,'#10b981');glow.addColorStop(1,'transparent');ctx.fillStyle=glow;ctx.fillRect(330,280,60,60)}
let pending=false;function schedule(){if(!pending){pending=true;requestAnimationFrame(()=>{pending=false;render()})}}for(const id of ['phase','az','incl','layers','mode'])$(id).addEventListener('input',schedule);render();
