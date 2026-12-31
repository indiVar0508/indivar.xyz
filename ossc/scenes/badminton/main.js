/* Badminton, doubles over the railway. */
(()=>{
'use strict';
const N=NightCity,{rr,ri,pick,chance,expo,noise,wpick}=N;
const {PI,cos,sin,min,max,abs,sqrt,hypot,exp,round,floor}=Math;
const tau=2*PI,clamp=(a,l=0,h=1)=>max(l,min(a,h)),mix=(a,b,t)=>a+(b-a)*t;
const ease=u=>clamp(u)**2*(3-2*clamp(u));
const canvas=document.getElementById('scene'),g=canvas.getContext('2d',{alpha:false});
const kits=[
 ['#d1fff1','#3af8ce','#079c99','#104f6b'],
 ['#fff5a2','#ff8846','#e24440','#862849'],
 ['#ffe9fd','#ff79ad','#be336a','#642858'],
 ['#e3f9ff','#6fd7ff','#367be0','#31358b'],
 ['#ffffd6','#ffe15b','#e8902e','#914038']
];
const skins=[['#ffdbac','#eda379','#a55b4c'],['#f8b881','#be704b','#763844'],['#ffe4cd','#ffbd90','#ba7062'],['#d28d6c','#8e4d3a','#53293a']];
const teams=[pick([kits[0],kits[3]]),pick([kits[1],kits[2],kits[4]])];
const players=Array.from({length:4},(_,i)=>({
  i,side:i<2?-1:1,team:i>>1,lane:i%2?1:-1,x:0,z:0,dx:0,dz:0,
  tone:pick(skins),hair:pick(['#13152e','#361f32','#251c36','#44243a']),
  pony:chance(.38),band:chance(.4),height:rr(.94,1.04),speed:rr(4.6,5.85),
  attack:rr(.66,1.54),netPlay:rr(.56,1.6),cross:rr(.22,.67),letter:ri(1,9)+i*10,phase:rr(0,tau),step:0,
  stride:0,nextBlink:expo(4),blink:-2,hit:null
}));
const counts={points:0,hits:0,smashes:0,longest:0,games:0};
const score=[0,0],games=[0,0],trail=[];
const dist=(a,b)=>hypot(b.x-a.x,b.z-a.z);
const mate=p=>players[p.i^1];
const pair=side=>side<0?players.slice(0,2):players.slice(2);
const point=(x,z,h=0)=>({x,z,h});
const tape=z=>1.524+.026*(z/3.05)**2;
let t=0,server=pick(players),event,bird,streak=0,scoreAt=-10,winner=-1,gameOver=false;
let train,trainAt=rr(1,8),flash=-5;
const names={short:'Short serve',flick:'Flick serve',drive:'Flat drive',smash:'Smash',drop:'Slice drop',
  lift:'High lift',net:'Net reply',clear:'Deep clear',block:'Soft block',push:'Push to the gap',kill:'Net kill'};
function walk(p,x,z,span,delay=0){
  const d=hypot(p.x-x,p.z-z);
  p.move={x:p.x,z:p.z,to:x,end:z,start:t+delay,span:max(.16,span,d/6.2),ax:0,az:0};
}
// Bow the supporting run around the striker when their straight paths would cross.
function clearLane(p){
  const q=mate(p),m=q.move;
  const x=q.x-p.x,z=q.z-p.z;
  const dx=m.to-p.move.to-x,dz=m.end-p.move.end-z;
  const length=hypot(dx,dz);
  if(length<.01)return;
  const u=-(x*dx+z*dz)/(length*length);
  const gap=(z*dx-x*dz)/length;
  if(u<=0||u>=1||abs(gap)>=1.12)return;
  const bend=(gap<0?-1:1)*min(1.45,(1.12-abs(gap))/max(.3,4*u*(1-u)));
  m.ax=-dz/length*bend;
  m.az=dx/length*bend;
}
function positions(){
  const right=score[server.team]%2===0;
  server.lane=right?-server.side:server.side;
  mate(server).lane=-server.lane;
  for(const p of players){
    const serving=p.team===server.team;
    const front=serving?p===server:p.lane===-server.lane;
    const x=p.side*(front?(serving?2.46:2.71):rr(4.45,5.25));
    const z=p.lane*(front?(serving?.61:1.12):rr(.81,1.76));
    p.home=point(x,z);
  }
}
function serviceSpot(){
  return point(server.home.x-server.side*.5,server.home.z,1.03);
}
function reset(first=false){
  if(gameOver){score.fill(0);gameOver=false;}
  positions();
  const span=first?.38:max(.85,...players.map(p=>dist(p,p.home)/3.55));
  for(const p of players){
    if(first)Object.assign(p,{x:p.home.x,z:p.home.z});
    walk(p,p.home.x,p.home.z,span);
  }
  clearLane(server);clearLane(pair(-server.side)[0]);
  event={type:'serve',start:t,span:span+rr(.28,.72),from:bird||serviceSpot(),to:serviceSpot(),spanWalk:span,carry:first||event.collector===server};
  if(!first)N.log('Ready to serve at '+score.join(' to ')+'.');
}
// A drag force slows the cork in all three axes. Solve the initial velocity for a given contact.
function at(s,age){
  const f=-Math.expm1(-s.k*age)/s.den;
  return point(mix(s.a.x,s.b.x,f),mix(s.a.z,s.b.z,f),mix(s.a.h,s.b.h,f)+s.g*(s.span*f-age));
}
function flight(a,b,span,kind){
  const k=rr(1.45,2.04),s={a,b,k,g:11.6/k,kind,start:t,span};
  for(let i=0;i<55;i++){
    s.den=-Math.expm1(-k*s.span);
    s.cross=-Math.log(1-s.den*a.x/(a.x-b.x))/k;
    const crossing=at(s,s.cross);
    if(crossing.h>tape(crossing.z)+.055)break;
    s.span+=.022;
  }
  return s;
}
function target(p,kind){
  const x=-p.side,lane=(bird.z<0?-1:1)*(chance(p.cross)?-1:1),deep=rr(4.15,5.83);
  let z=lane*rr(.65,2.69);
  if(chance(.3))z=clamp(bird.z+rr(-.57,.57),-2.55,2.55);
  if(kind==='short'||kind==='flick'){
    z=-p.lane*rr(.42,1.88);
    return kind==='short'?[point(x*rr(1.75,2.24),z,rr(1.18,1.53)),rr(.68,.85)]:
      [point(x*rr(4.22,5.05),z,rr(2.01,2.46)),rr(1.07,1.29)];
  }
  if(kind==='clear'||kind==='lift')return [point(x*deep,z,rr(2.05,2.58)),rr(1.27,1.67)];
  if((kind==='net'||kind==='block')&&chance(.24))return [point(x*rr(.67,1.31),z,rr(1.62,1.89)),rr(.55,.77)];
  if(kind==='drop'||kind==='block'||kind==='net')return [point(x*rr(.54,1.68),z,rr(.53,1.23)),rr(.59,.92)];
  if(kind==='smash'||kind==='kill')return [point(x*rr(2.53,4.88),z,rr(.52,1.14)),rr(.39,.56)];
  if(kind==='push')return [point(x*rr(2.45,3.96),rr(-.57,.57),rr(1,1.7)),rr(.59,.82)];
  return [point(x*rr(2.46,4.5),z,rr(1.21,1.79)),rr(.48,.78)];
}
function choose(p,last){
  const h=bird.h,fore=abs(bird.x)<1.85;
  // Read the defence before committing to the overhead swing.
  if(h>2){
    const depth=min(...pair(-p.side).map(q=>abs(q.x)));
    return wpick([['smash',5*p.attack],['clear',depth<2?4.5:2.2],['drop',p.netPlay*(depth>3?4:1.8)]]);
  }
  if(h>1.58&&fore)return pick(['kill','net','push','kill']);
  if(last==='smash'||last==='kill')return pick(['block','lift','drive','lift']);
  if(h<1.13)return fore?pick(['net','lift','lift','push']):pick(['lift','block','lift']);
  return wpick([['drive',3],['push',1.2],['lift',2.8],['net',p.netPlay*(fore?2:.35)]]);
}
function destination(p,b){
  const reach=b.h>1.94?.32:b.h<1.1?.82:.61;
  return point(p.side*clamp(abs(b.x)+reach,.75,6.52),clamp(b.z+(p.z>b.z?.24:-.24),-2.78,2.78));
}
// Reserve the landing lane for the striker. A high lift gives the other pair time to defend abreast.
function cover(p,other,goal,s){
  const d=dist(p,goal),stretch=clamp((d-1.6)/2);
  p.hit={at:t+s.span,spot:s.b,stretch,jump:s.b.h>2.26?rr(.21,.45):0,kind:s.kind};
  walk(p,goal.x,goal.z,s.span-.075,.055);
  const lane=goal.z>0?-1:1;
  const front=abs(goal.x)>3.88;
  walk(other,p.side*(front?rr(1.65,2.93):rr(4.09,5.46)),lane*rr(.65,1.77),s.span*.93,.04);
}
function launch(p,kind){
  const a=bird,[b,span]=target(p,kind),s=flight(a,b,span,kind);
  const [one,two]=pair(-p.side);
  const effort=q=>dist(q,destination(q,b))/q.speed+(q.lane*b.z<0?.054:0);
  const receiver=streak===0?(one.lane===-p.lane?one:two):effort(one)<effort(two)?one:two;
  const spot=destination(receiver,b);
  const rush=effort(receiver)/s.span;
  const miss=streak>0&&(rush>1.19||dist(receiver,spot)>6.2*(s.span-.075)||chance(.018+.068*rush**3+.005*streak));
  if(miss){
    const short=clamp(.44/rush,.34,.78);
    spot.x=mix(receiver.x,spot.x,short);
    spot.z=mix(receiver.z,spot.z,short);
  }
  cover(receiver,mate(receiver),spot,s);
  if(miss)receiver.hit.spot=point(spot.x-receiver.side*.65,spot.z,.54);
  const partner=mate(p),high=kind==='lift'||kind==='clear';
  const lane=p.z<0?-1:1;
  const front=abs(p.x)<abs(partner.x);
  const recovery=high?rr(3.3,4.04):front?rr(1.62,2.31):rr(4.28,5.05);
  walk(p,p.side*recovery,lane*(high?1.55:rr(.37,1.19)),max(.32,s.span*.85),.11);
  walk(partner,p.side*(high?rr(3.32,4.24):front?rr(4.3,5.07):rr(1.69,2.58)),-lane*(high?1.51:rr(.48,1.44)),s.span,.04);
  clearLane(receiver);clearLane(p);
  s.player=p;s.receiver=receiver;s.miss=miss;s.type='rally';
  s.net=streak>1&&chance(.017)&&at(s,s.cross).h<1.81;
  if(s.net){
    s.drop=at(s,s.cross);
    s.dip=s.drop.h-tape(s.drop.z)+rr(.025,.19);
    s.drop.h-=s.dip;
  }
  event=s;
  if(!p.hit||p.hit.at<t-.03)p.hit={at:t,spot:a,stretch:0,jump:0};
  p.hit.kind=kind;
  streak++;counts.hits++;
  if(kind==='smash'||kind==='kill'){counts.smashes++;flash=t;}
  N.log(names[kind]+' by #'+p.letter+'.');
  N.stats(counts);
  if(N.DEBUG){
    console.assert(s.cross>0&&s.cross<s.span&&at(s,s.cross).h>=1.52,'Invalid crossing');
    console.assert(p.side!==receiver.side&&receiver.side*b.x>0,'Wrong side of court');
  }
}
function finish(side){
  const team=side===-1?0:1;
  score[team]++;
  if(team!==server.team)server=pair(side).find(p=>p.lane===(score[team]%2?side:-side));
  winner=team;scoreAt=t;
  counts.points++;counts.longest=max(counts.longest,streak);
  N.log(streak+' shots. Point to #'+server.letter+' and #'+mate(server).letter+'.');
  streak=0;
  gameOver=score[team]>=21&&(score[team]-score[1-team]>=2||score[team]===30);
  if(gameOver){games[team]++;counts.games++;N.log('Game, '+score.join(' to ')+'.');}
  N.stats(counts);
  bird.h=.045;
  const collector=pair(bird.x<0?-1:1).reduce((a,b)=>dist(a,bird)<dist(b,bird)?a:b);
  const duration=max(gameOver?2.45:.73,dist(collector,bird)/3.8+.38);
  event={type:'pickup',start:t,span:duration,collector,from:{...bird}};
  walk(collector,bird.x+collector.side*.54,bird.z,duration-.2,.15);
  collector.hit={spot:bird,at:t+duration,stretch:1,jump:0,kind:'pickup'};
}
function move(p,dt){
  const m=p.move,u=clamp((t-m.start)/m.span);
  const oldX=p.x,oldZ=p.z;
  const f=ease(u)*.69+u*.31;
  const arc=4*f*(1-f);
  p.x=p.side*max(.57,p.side*(mix(m.x,m.to,f)+arc*m.ax));
  p.z=mix(m.z,m.end,f)+arc*m.az;
  p.dx=(p.x-oldX)/dt;p.dz=(p.z-oldZ)/dt;
  const speed=hypot(p.dx,p.dz);
  p.step+=min(6.6,speed)*dt*4.25;
  p.stride+=(min(1,speed*.53)-p.stride)*dt*19;
  if(t>p.nextBlink){p.blink=t;p.nextBlink=t+1+expo(3.7);}
}
function update(dt){
  t+=dt;
  for(const p of players)move(p,dt);
  const s=event,u=t-s.start;
  if(s.type==='rally'){
    bird=at(s,u);
    if(s.net&&u<s.cross)bird.h-=s.dip*(u/s.cross)**2;
    if(s.net&&u>=s.cross){
      const f=u-s.cross;
      bird=point(s.player.side*f*.5,s.drop.z,s.drop.h-5.8*f*f-.6*f);
    }
    if(bird.h<=0){
      const outside=abs(bird.x)>6.7||abs(bird.z)>3.05;
      finish(outside||s.net?-s.player.side:s.player.side);
    }else if(!s.net&&!s.miss&&u>=s.span){
      bird=s.b;
      launch(s.receiver,choose(s.receiver,s.kind));
    }
  }else if(s.type==='pickup'){
    bird={...s.from,h:.045+max(0,sin(min(PI,u*14)))*.106};
    if(u>=s.span)reset();
  }else{
    const f=clamp(u/s.spanWalk);
    if(s.carry){
      bird=point(server.x-server.side*.5,server.z,mix(s.from.h,s.to.h,ease(f*3.4)));
    }else{
      const arc=s.from.x*s.to.x<0?2.35:1.06;
      bird=point(mix(s.from.x,s.to.x,f),mix(s.from.z,s.to.z,f),mix(s.from.h,s.to.h,f)+4*f*(1-f)*arc);
    }
    if(u>=s.span)launch(server,chance(.21)?'flick':'short');
  }
  trail.push({...bird});if(trail.length>14)trail.shift();
  if(!train&&t>=trainAt)train={start:t,span:rr(7,14),dir:pick([-1,1])};
  if(train&&t>train.start+train.span){train=null;trainAt=t+6+expo(16);}
  if(N.DEBUG)console.assert(Number.isFinite(bird.x+bird.z+bird.h)&&bird.h>=0,'Shuttle lost');
}
reset(true);
bird=serviceSpot();
let ticks=0;
// Sample real playback only. Resizing must never change a shot or consume the simulation seed.
let seconds=0,frames=0;
function playback(dt){
  if(!N.EMBED){
    if(document.hidden)return;
    if(budget>450000&&canvas.width*canvas.height>540000){
      seconds+=dt/N.SPEED;frames++;
      if(seconds>=2){
        if(frames<40*seconds){budget=450000;restore();}
        seconds=frames=0;
      }
    }
  }
  advance(dt);
}
function advance(dt){
  ticks+=dt*120;
  while(ticks>=1-1e-8){ticks--;update(1/120);}
}
advance(rr(1.44,2.48));

// The length of the court is x, the doubles sidelines are z, in metres.
let W,H,S,V,Y,Z,wall,portrait,base,frame,c=g,crowd,lights;
const steel='#11152c',ink='#11132a',white='#fffbe4';
const stream=key=>N.sfc32(...N.cyrb128(N.seed+'/'+key));
function path(...a){
  c.beginPath();c.moveTo(a[0],a[1]);
  for(let i=2;i<a.length;i+=2)c.lineTo(a[i],a[i+1]);
}
function poly(color,...a){path(...a);c.closePath();c.fillStyle=color;c.fill();}
function line(color,w,...a){path(...a);c.strokeStyle=color;c.lineWidth=w;c.stroke();}
function box(color,x,y,w,h){c.fillStyle=color;c.fillRect(x,y,w,h);}
function oval(color,x,y,w,h=w,tilt=0){
  c.beginPath();c.ellipse(x,y,w,h,tilt,0,tau);c.fillStyle=color;c.fill();
}
function glow(x,y,r,color){
  const a=c.createRadialGradient(x,y,0,x,y,r);
  a.addColorStop(0,color);a.addColorStop(1,color.slice(0,7)+'00');box(a,x-r,y-r,2*r,2*r);
}
function grad(y,h,...tones){
  const a=c.createLinearGradient(0,y,0,y+h);
  tones.forEach((v,i)=>a.addColorStop(i/(tones.length-1),v));return a;
}
function start(x,y,k=1,a=0){
  c.save();c.translate(x,y);c.rotate(a);c.scale(k,k);
}
function P(x,z,h=0){
  const d=portrait?x:z;
  const q=1/(1-d/(portrait?32:24));
  // Foreshorten the overhead space to keep high clears in the frame.
  if(h>2.6)h=2.6+(h-2.6)/(1+.43*(h-2.6));
  // Offset the sideline view so the posts separate while the sidelines stay level.
  return [W/2+S*(portrait?-z*q:(x-.245*z)*q+.59),Y+(Z*d-h*V)*q,q];
}
const xy=(...a)=>P(...a).slice(0,2);
function rect(color,x,z,w,d){
  poly(color,...xy(x,z),...xy(x+w,z),...xy(x+w,z+d),...xy(x,z+d));
}
function paintCourt(r){
  box(grad(wall,H-wall,'#362338','#976047','#cb8751','#975144','#371f34'),0,wall,W,H-wall);
  const plank=max(4,H*.014);
  for(let y=wall;y<H;y+=plank){
    for(let x=-r()*S*3;x<W;){
      const w=S*(1+r()*3);
      box(r()<.5?'#30142b21':'#ffc5761a',x,y,w,plank);
      box('#3d1f383b',x,y,1,plank);
      for(let j=0;j<10;j++)box('#ffda9411',x+r()*w*.67,y+r()*plank,r()*w*.38,1);
      x+=w;
    }
    box('#381e3661',0,y,W,1);box('#ffcba635',0,y+1,W,1);
  }
  for(let i=0;i<24;i++){
    const x=r()*W,w=S*(.11+r()*.84);
    box(grad(wall,H-wall,'#f5c68d00','#ffeea955','#ffca8600'),x,wall,w,H-wall);
  }
  rect('#17172c99',-7.24,-3.56,14.55,7.23);
  rect('#0b3d4d',-7.22,-3.6,14.44,7.2);
  rect(grad(Y-4*Z,Z*9,'#123952','#197474','#177370','#0c4056'),-7.18,-3.56,14.36,7.12);
  rect(grad(Y-4*Z,Z*9,'#136273','#139381','#1a9981','#117779'),-6.7,-3.05,13.4,6.1);
  for(let i=-6;i<7;i++)rect(i%2?'#b3ffe909':'#09475a09',i-.5,-3.05,1,6.1);
  for(let i=0;i<5;i++){
    const x=W*(i+.5)/5;
    start(x,Y);
    c.scale(.86,1.65);glow(0,0,S*2.4,'#83ffda22');c.restore();
  }
  for(let i=0;i<4200;i++){
    const [x,y]=P(r()*14-7,r()*6.8-3.4);
    box(i%2?'#002b4612':'#e4fff214',x,y,r()*4+1,1);
  }
  const paint='#c3f5dc',w=.042;
  for(const z of [-3.05,-2.59,2.59,3.05])rect(paint,-6.7,z-w/2,13.4,w);
  for(const side of [-1,1]){
    for(const x of [1.98,5.94,6.7])rect(paint,x*side-w/2,-3.07,w,6.14);
    rect(paint,side*1.98,-w/2,side*4.72,w);
    for(let i=0;i<3;i++){
      const x=side*(6.84+i*.09);
      poly('#7bcdba',...xy(x,-.38),...xy(x+.046*side,-.24),...xy(x+.046*side,.37),...xy(x,.23));
    }
  }
  rect('#061e3f31',-.065,-3.19,.13,6.38);
  for(const z of [-3.15,3.15]){
    const [x,y]=P(0,z);
    oval('#03132979',x,y,S*.27,S*.052);
  }
}
const skyTint=pick(['#fa8478','#fbac75','#c183db']);
function skyline(r){
  const h=wall*.9;
  box(grad(0,h,'#070f33','#273a85','#7767ae',skyTint),0,0,W,wall);
  lights=[];
  for(let i=0;i<235;i++)box('#e6eeff98',r()*W,r()*h,.7+r(),1);
  for(let i=0;i<48;i++){
    const x=r()*W,y=h*(.3+r()*.54);
    oval('#fbb7ec12',x,y,W*(.02+r()*.077),h*r()*.023);
  }
  const mx=W*(.22+r()*.07),my=.383*h,m=min(h*.112,W*.037);
  glow(mx,my,4*m,'#ffeac69f');oval('#fff5c9',mx,my,m);
  for(let i=0;i<12;i++)oval('#e9bca335',mx+(r()-.5)*m*1.32,my+(r()-.5)*m*1.13,m*r()*.21);
  for(let row=0;row<3;row++){
    for(let x=-8;x<W;){
      const w=(r()*.163+.056)*h;
      const y=h*(.58+.1*row+(r()-.5)*.39)-(.18*h*(r()<.17));
      const color=['#584887','#33386b','#172951'][row];
      box(color,x,y,w,wall-y);
      box('#aca6da25',x,y,w*.17,h-y);
      box('#17173944',x+w*.74,y,w*.26,h-y);
      if(r()<.48){
        box(color,x+.26*w,y-.09*w,w*.56,w*.1);
        if(r()<.63){
          box(color,x+.68*w,y-.55*w,1,w*.52);
          lights.push([x+.68*w,y-.55*w,r()*tau]);
        }
      }
      const tone=['#ffc898','#90f4ff','#ffa595'][floor(r()*3)];
      const pitch=max(3,h*.029);
      for(let u=x+2;u<x+w-1;u+=pitch)for(let v=y+2;v<h;v+=pitch*1.43){
        if(r()<.31)box(tone+(r()<.42?'d9':'55'),u,v,pitch*.56,pitch*.68);
      }
      if(r()<.36)box(tone,x+1,y,w-2,1.4);
      x+=w+h*r()*.04;
    }
  }
}
function bag(x,y,k,color){
  start(x,y,k);
  oval('#090c22a8',0,1,33,4);
  line('#15142e',3,-9,-12,-5,-22,5,-22,11,-13);
  poly(ink,-27,0,-24,-15,-16,-20,17,-19,25,-12,27,0);
  poly(color,-25,-2,-22,-13,-16,-18,14,-17,20,-13,21,-2);
  poly('#0c163d90',-24,-2,-21,-9,21,-13,21,-2);
  line('#ffffffbb',1.6,-22,-12,15,-14,22,-7);
  for(const d of [-12,9])line('#11172e',3,d,-18,d-2,-2);
  c.restore();
}
function hall(r){
  const h=wall*.9,unit=min(H/690,W/860),rail=h*.84;
  box('#0e1431',0,rail,W,wall-rail);
  box('#eba06f',0,rail,W,unit*2);
  box('#484567',0,rail+unit*6,W,unit*5);
  const bay=W/(portrait?4:8);
  for(let j=0;j<=(portrait?4:8);j++){
    const x=j*bay;
    box('#161737',x-4*unit,0,8*unit,wall);
    box('#524864',x+4*unit,0,2*unit,rail);
    box('#0c122f',x+6*unit,0,unit*1.5,rail);
    for(const d of [-1,1])line('#171a3a',3*unit,x,wall*.42,x+d*bay*.34,0);
    for(let z=1;z<=2;z++){
      box('#191c41ab',x+z*bay/3,0,2*unit,rail);
      poly('#f2ecff0b',x+z*bay/3,0,x+(z+.3)*bay/3,0,x+z*bay/3-19,rail,x+z*bay/3-35,rail);
    }
  }
  for(const v of [.245,.61]){
    box('#131832',0,h*v,W,unit*3);
    box('#9d99b866',0,h*v+3*unit,W,unit);
  }
  box(grad(rail+unit*12,wall-rail-unit*12,'#28365a','#182141','#18213b'),0,rail+12*unit,W,wall-rail-12*unit);
  box('#080e20',0,wall-8*unit,W,unit*9);
  box('#ff9668',0,wall-4*unit,W,unit*1.6);
  for(let x=0;x<W;x+=26*unit)box('#080e205c',x,rail+unit*12,unit,wall-rail-19*unit);
  for(const d of [-1,1]){
    const x=W*(.5+d*.35);
    start(x,0,unit);
    poly('#131a37',-23,0,23,0,23,103,0,114,-23,103);
    poly(d<0?'#107875':'#b14243',-20,0,20,0,20,101,0,111,-20,101);
    for(let j=0;j<3;j++)line('#fff3c5',4,-14,69+j*8,0,78+j*8,14,69+j*8);
    oval('#ffe5bc',0,47,12);
    line('#323050',2,-6,42,4,52,8,45);
    c.restore();
  }
  // Steel roof and suspended light bars.
  box('#0b1028',0,0,W,unit*20);
  for(let x=0;x<W;x+=62*unit)line('#24223e',4*unit,x,7*unit,x+30*unit,28*unit,x+62*unit,7*unit);
  box('#11172e',0,28*unit,W,6*unit);
  for(let i=0;i<4;i++){
    const x=W*[.068,.34,.66,.932][i],y=unit*(i===0||i===3?42:56),w=W*.085;
    for(const d of [-1,1])line(ink,2*unit,x+d*w*.31,0,x+d*w*.31,y);
    box('#101331',x-w*.54,y-7*unit,w*1.08,10*unit);
    box('#a0ebff',x-w*.5,y,w,4*unit);
    box('#ffffff',x-w*.47,y,w*.94,2*unit);
    start(x,y);c.scale(1,.34);glow(0,0,w,'#8fe5ff91');c.restore();
    poly(grad(y,wall,'#c8eaff36','#cdefff00'),x-w*.5,y,x+w*.5,y,x+w*1.22,wall+50,x-w*1.22,wall+50);
  }
  crowd=[];
  for(const d of [-1,1]){
    const x=W*(.5+.287*d),k=min(S*.012,W/1270);
    box('#071633',x-110*k,wall-21*k,220*k,20*k);
    box('#b4654e',x-110*k,wall-21*k,220*k,5*k);
    box('#f2a16c',x-110*k,wall-21*k,220*k,1*k);
    for(let i=-2;i<=2;i++)if(r()<.72||i===0)crowd.push({x:x+40*k*i,y:wall,k,phase:r()*tau,
      jersey:['#668eca','#ffba74','#d66b74','#46b99d','#f5e2b3'][floor(r()*5)]});
    bag(x-d*115*k,wall+7*k,k,d===1?'#525eba':'#b14b51');
    for(let i=0;i<3;i++){
      const u=x+d*(118+i*10)*k;
      box('#79bdd6',u,wall-13*k,6*k,16*k);box('#ddf8ff',u+k,wall-16*k,4*k,5*k);
      box('#eef5ec',u,wall-7*k,6*k,4*k);
    }
  }
}
function cache(paint,key,height=H){
  const layer=document.createElement('canvas');
  layer.width=W;layer.height=height;
  layer.addEventListener('contextlost',restore);
  c=layer.getContext('2d');paint(stream(key));c=g;
  return layer;
}
let budget=N.LOWQ?410000:960000;
function layout(){
  // Same minimum virtual viewport as Beach Volleyball: at card sizes the raw
  // innerWidth made the doubles court cramped and cut off the right side.
  const scale=max(500/innerWidth,360/innerHeight,min(devicePixelRatio||1,1.6,sqrt(budget/max(1,innerWidth*innerHeight))));
  W=canvas.width=max(1,round(innerWidth*scale));H=canvas.height=max(1,round(innerHeight*scale));
  portrait=W/H<1.04;
  S=portrait?min(W/9.15,H/12.4):min(W/18.55,H/8.3);
  Z=portrait?min(H*.038,S*1.04):min(H*.064,S*.7);
  V=portrait?S*.87:min(S*.94,H*.103);
  Y=H*.88-Z*(portrait?8.62:4.8);
  wall=Y-Z*(portrait?6.27:3.91);
  base=cache(r=>{skyline(r);paintCourt(r);},'hall');
  frame=cache(hall,'stand',Math.ceil(wall+max(50,S*.24)));
}
function restore(){
  if(!base)return;
  base=null;requestAnimationFrame(draw);
}
canvas.addEventListener('contextrestored',restore);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&N.RM)draw();});
addEventListener('resize',restore);

function rail(){
  if(train){
    const f=(t-train.start)/train.span,k=wall*.00098;
    start(train.dir>0?mix(-W*.85,W,f):mix(W,-W*.85,f),wall*.756);
    for(let i=0;i<6;i++){
      const x=i*W*.14,w=W*.137;
      box('#4c5487',x,-86*k,w,86*k);box('#cc6871',x,-25*k,w,9*k);
      box('#a8afc7',x,-86*k,w,6*k);
      for(let j=0;j<7;j++)box(j%3?'#fff2c0':'#faab76',x+w*(.035+j*.137),-66*k,w*.095,30*k);
    }
    const x=train.dir>0?W*.837:0;
    glow(x,-34*k,k*115,'#ffdb8cd4');oval(white,x,-34*k,k*11);
    c.restore();
  }
  for(const [x,y,a] of lights)if(sin(t*3+a)>.4){box('#ff6976',x,y,2,2);glow(x,y,7,'#ff465676');}
  c.drawImage(frame,0,0);
  for(const v of crowd){
    const u=t-scoreAt-v.phase*.08;
    const clap=u>0&&u<1.6?sin(u*17):0,lean=sin(v.phase+t*.88)*1.8;
    start(v.x,v.y,v.k);
    line('#0a112c',8,-8,-17,-9,-4,-15,-2);line('#0a112c',8,6,-17,9,-4,14,-3);
    line('#abcacc',3,-9,-3,-16,-2);line('#abcacc',3,9,-4,15,-3);
    poly(v.jersey,-11,-18,lean-10,-42,lean+10,-42,11,-18);
    oval('#d99c82',lean,-47,7,9);oval('#131630',lean,-52,8,6);
    for(const d of [-1,1])line('#cb866e',4,lean+d*10,-38,d*13,-25,d*(5+4*clap),clap?-36-4*clap:-21);
    c.restore();
  }
}
const digits=['1111110','0110000','1101101','1111001','0110011','1011011','1011111','1110000','1111111','1111011'];
function number(n,x,color){
  const marks=[[1,0,9,2],[10,1,2,9],[10,12,2,9],[1,20,9,2],[0,12,2,9],[0,1,2,9],[1,10,9,2]];
  for(const [i,v] of String(n).padStart(2,'0').split('').entries()){
    start(x+i*16,0);
    marks.forEach(([a,b,w,h],j)=>box(digits[v][j]==='1'?color:'#222d40',a,b,w,h));
    c.restore();
  }
}
function board(){
  const k=min(W/315,wall/159,H/452);
  start(W*.5,wall*(portrait?.54:.45),k);
  for(const d of [-1,1])box('#0c1429',d*42,-200,2,200);
  box('#0b1024',-58,-13,116,51);box('#54506b',-57,-12,114,47);
  box('#080d20',-56,-10,112,44);
  for(let j=0;j<2;j++){
    const d=j*2-1,x=d*27,col=teams[j][1];
    box(col,x-21,-6,42,2);glow(x,11,t-scoreAt<.5&&winner===j?32:21,col+'3e');
    number(score[j],x-14,col);
    if(server.team===j)oval('#ffdf7b',d*48,11,2);
    for(let i=0;i<min(5,games[j]);i++)box(col,x-11+5*i,27,3,2);
  }
  for(const y of [5,15])box('#fff6cf',-1.5,y,3,3);
  c.restore();
}
function net(){
  const ends=[-3.13,3.13],base='#1b2c46';
  for(const z of ends){
    const [x,y,q]=P(0,z),u=S*q;
    box('#112437',x-u*.11,y-u*.13,u*.22,u*.16);
    box('#497289',x-u*.11,y-u*.13,u*.22,u*.04);
  }
  poly('#08243b65',...xy(0,-3.09,1.55),...xy(0,3.09,1.55),...xy(0,3.09,.78),...xy(0,-3.09,.78));
  c.beginPath();
  for(let z=-3.07;z<=3.07;z+=portrait?.11:.25){
    c.moveTo(...xy(0,z,.78));c.lineTo(...xy(0,z,tape(z)));
  }
  for(let i=0;i<=9;i++){
    const h=.78+i*.083;
    c.moveTo(...xy(0,-3.1,h+.025));c.lineTo(...xy(0,0,h));c.lineTo(...xy(0,3.1,h+.025));
  }
  c.lineWidth=max(.7,S*.013);c.strokeStyle='#061832c9';c.stroke();
  line('#d8fcf8b5',max(1,S*.018),...xy(0,-3.1,.805),...xy(0,0,.78),...xy(0,3.1,.805));
  for(const [color,w] of [[base,.092],[white,.056]])line(color,w*S,...xy(0,-3.13,1.55),...xy(0,0,1.524),...xy(0,3.13,1.55));
  for(const z of ends){
    const foot=xy(0,z),top=xy(0,z,1.59);
    line(base,.088*S,...foot,...top);line('#ffbd4c',.057*S,...foot,...top);
    line('#123b56',.116*S,...foot,...xy(0,z,.66));
    line('#3a7390',.055*S,...foot,...xy(0,z,.66));
    oval('#fffab6',...top,.048*S);
  }
}
function limb(a,b,w,v,light,shade){
  const x=b[0]-a[0],y=b[1]-a[1],d=hypot(x,y)||1;
  start(...a,1,Math.atan2(y,x));
  poly(ink,-1,-w-1,d+1,-v-1,d+1,v+1,-1,w+1);
  oval(ink,0,0,w+1);oval(ink,d,0,v+1);
  poly(shade,0,-w,d,-v,d,v,0,w);oval(shade,0,0,w);oval(shade,d,0,v);
  poly(light,0,-w,d,-v,d*.89,.15*v,d*.32,.35*w,0,w*.13);
  c.restore();
}
function racket(hand,head,col){
  const a=Math.atan2(head[1]-hand[1],head[0]-hand[0]);
  line('#1e1b39',2.35,...hand,...head);line('#f8d69b',1.1,...hand,...head);
  line(ink,3.2,...hand,hand[0]+8*cos(a),hand[1]+8*sin(a));
  start(...head,1,a);
  oval('#cfecff5c',0,0,9,6.5);
  for(let i=-2;i<=2;i++){
    const h=sqrt(1-(i/3)**2);
    line('#f5ffffb0',.52,-8.7*h,i*2,8.7*h,i*2);
    line('#d6faffbd',.52,i*2.7,-6*h,i*2.7,6*h);
  }
  for(const [v,w] of [[ink,2.75],[col,1.54]]){
    c.beginPath();c.ellipse(0,0,9,6.6,0,0,tau);c.strokeStyle=v;c.lineWidth=w;c.stroke();
  }
  c.restore();
}
function shade(p){
  const [x,y,q]=P(p.x,p.z);
  start(x,y,q*S);
  oval('#07345236',.13,.13,.74,.17,.35);
  oval('#052d396a',0,.035,.48,.106);
  c.restore();
}
function athlete(p){
  const [x,y,q]=P(p.x,p.z),k=q*V/60*p.height;
  const d=portrait?(p.i%2?1:-1):-p.side;
  const back=portrait?p.side>0:p.side<0;
  const hit=p.hit,dt=hit?t-hit.at:10;
  const load=ease((dt+.42)/.23)*(1-ease((dt+.18)/.18));
  const impact=ease((dt+.19)/.19)*(1-ease(dt/.22));
  const follow=ease(dt/.18)*(1-ease((dt-.18)/.28));
  const serve=p===server&&event.type==='serve'&&t-event.start>event.spanWalk-.18;
  const since=t-scoreAt-.08*(1+sin(p.phase));
  const cheer=p.team===winner&&p!==event.collector&&noise(scoreAt+p.phase)>.26?ease(since/.22)*(1-ease((since-.4)/.28)):0;
  const active=event.type==='rally';
  const low=hit&&hit.spot.h<1.2?1:0,high=hit&&hit.spot.h>1.9?1:0;
  const strike=impact+load*.55+follow*.35;
  const jump=hit?hit.jump*60*max(0,1-((dt+.025)/.235)**2):0;
  const reach=hit?hit.stretch:0;
  const stride=p.stride,step=sin(p.step),breath=sin(t*3+p.phase);
  const bend=(active?5:2)+load*5+low*(impact*16+load*6)+stride*3+reach*impact*4;
  const split=active&&p.side!==event.player.side?max(0,1-((t-event.start-.06)/.11)**2):0;
  const lift=jump+stride*abs(step)*3+breath*.78+split*3.4;
  const tilt=(7+stride*3+impact*(low?15:high?-7:6)-load*high*9+follow*9-7*cheer)*(portrait?.42:1);
  const hip=[0,-50+bend-lift],shoulder=[tilt,hip[1]-28+tilt*.19],neck=[tilt+2,shoulder[1]-4];
  const [bright,shirt,shirtLow,trim]=teams[p.team],skin=p.tone;
  start(x,y,k);c.scale(d,1);
  function leg(side){
    const front=side===1;
    const span=(13+6*stride+low*strike*14+strike*3)*(portrait?.81:1);
    const phase=step*stride*16;
    const foot=[side*(span+phase)-lift*.26,-3-split*3.4-jump*(front?.72:1.55)-max(0,side*cos(p.step))*stride*14];
    const knee=[mix(foot[0],side*6,.5)+7+bend*.42+(front?4:0),mix(foot[1],hip[1],.48)-4];
    const thigh=[side*6,hip[1]+2],shorts=[mix(thigh[0],knee[0],.53),mix(thigh[1],knee[1],.54)];
    limb(knee,foot,4.6,2.5,skin[1],skin[2]);
    limb([mix(foot[0],knee[0],.44),mix(foot[1],knee[1],.44)],foot,3.5,2.7,white,'#8ba8bc');
    limb(shorts,knee,5.9,4.4,skin[1],skin[2]);
    limb(thigh,shorts,7.5,7.4,front?'#28305c':'#1e274d','#151934');
    line(shirt,1.9,thigh[0]-side*4,thigh[1],shorts[0]-side*5,shorts[1]);
    start(...foot,1,front?-.05:.16+stride*.27);
    if(portrait)c.scale(side*.78,1);
    poly(ink,-5,-5,4,-5,12,-1,13,4,-6,4);
    poly(white,-4,-4,4,-4,11,0,11,2,-5,2);
    line(shirt,1.9,-4,0,1,1,5,-2);box(trim,-5,2,17,1.3);
    c.restore();
  }
  leg(-1);leg(1);
  const spare=[shoulder[0]-9,shoulder[1]];
  const elbow=[spare[0]-11-14*strike,spare[1]+14-14*strike];
  const palm=[elbow[0]+10+14*(1-strike),elbow[1]+1-15*load-9*jump/24];
  palm[0]=mix(palm[0],-21,cheer);palm[1]-=cheer*(26+6*sin(since*14+p.phase));
  if(serve){palm[0]=portrait?7:26;palm[1]=-58;}
  limb(spare,elbow,4.7,3.1,skin[1],skin[2]);limb(elbow,palm,3.4,2.3,skin[1],skin[2]);oval(skin[0],...palm,3);
  const u=shoulder[0],v=shoulder[1],h=hip[1];
  poly(ink,-12,h+2,u-14,v+2,u-6,v-5,u+7,v-5,u+14,v+3,11,h+1);
  poly(shirtLow,-11,h+1,u-13,v+2,u-6,v-4,u+7,v-4,u+13,v+2,10,h);
  poly(shirt,-7,h-4,u-13,v+2,u-5,v-4,u+7,v-3,u+11,v+4,8,h-12);
  poly(trim,-10,h-6,8,h-14,8,h-10,-9,h-3);
  line(bright,1.7,u-12,v+2,u-6,v-3,u+6,v-3);
  if(back){
    start(u*.8,v+11,.47);c.scale(d,1);number(p.letter,-13,ink);c.restore();
  }else{box(white,u+5,v+4,4,3);line(trim,2,u-5,v-3,u,v+2,u+4,v-2);}
  limb(neck,[u,v+1],4,3.8,skin[1],skin[2]);
  const watch=clamp((bird.h-1.65)*-.15,-.5,.28);
  start(neck[0]+1.4,neck[1]-7,1,watch+stride*.08);
  if(p.pony){
    line(ink,6,-5,-4,-12,-7,-16,1+stride*5*step,-21,5+stride*7*step);
    line(p.hair,3,-5,-5,-12,-7,-16,-1+stride*5*step);
    oval(shirt,-10,-6,2.1);
  }
  oval(ink,0,0,8.9,10.7);oval(skin[2],0,0,7.9,9.6);
  if(portrait){
    oval(skin[1],0,0,7.9,9.6);
    if(back)oval(p.hair,0,0,8.6,8.8);
    else{
      if(t-p.blink>.11)for(const j of [-4,3])box(ink,j,0,2,2.3);
      line(ink,1,-1,5,2,5);
    }
  }else{
    poly(skin[1],-1,-6,7,-5,8,-1,10,3,8,4,6,9,1,9,-4,2);
    poly(skin[0],4,-5,7,-5,8,1,6,5,3,1);
    if(t-p.blink>.11)box(ink,5,-.3,2.3,2.1);
    line(ink,1,5,5,7,5);
  }
  oval(ink,-.7,-4.8,8.8,7.6);
  poly(p.hair,-9,-1,-11,-8,-8,-7,-8,-12,-4,-10,0,-14,3,-11,9,-10,7,-8,11,-6,5,-3,-1,-2,-4,5,-7,6);
  line('#9c8aab',1.4,-8,-8,-5,-10,-2,-10);
  if(p.band)line(bright,2.6,-9,-1,0,-3,8,-3);
  oval(skin[1],portrait?-7:-2,2,2.55);c.restore();
  const arm=[u+(portrait?10:back?-6:6),v+2];
  let rx=u+36+5*stride,ry=arm[1]-11+5*breath+stride*8*step;
  if(serve){rx=portrait?8:29;ry=-61;}
  ry+=cheer*23;
  if(hit&&dt>-.45&&dt<.5){
    const spot=P(hit.spot.x,hit.spot.z,hit.spot.h);
    rx=mix(rx,arm[0]+(high?-24:7),load);
    ry=mix(ry,arm[1]+(high?-41:22),load);
    rx=mix(rx,arm[0]+(high?34:23),follow);
    ry=mix(ry,arm[1]+(high?31:-30),follow);
    rx=mix(rx,(spot[0]-x)*d/k,impact);
    ry=mix(ry,(spot[1]-y)/k,impact);
  }
  const reachX=rx-arm[0],reachY=ry-arm[1],distance=hypot(reachX,reachY)||1;
  const a=Math.atan2(reachY,reachX)-clamp((57-distance)*.024,0,.94);
  const shaft=portrait?clamp(distance*.73,13,29):29;
  const hand=[rx-shaft*cos(a-.25*(1-impact)),ry-shaft*sin(a-.25*(1-impact))];
  const wrist=[mix(arm[0],hand[0],.45)-6,mix(arm[1],hand[1],.45)+10*(1-.6*impact)];
  limb(arm,wrist,4.3,3.2,skin[1],skin[2]);
  limb(arm,[mix(arm[0],wrist[0],.5),mix(arm[1],wrist[1],.5)],5.1,4.4,shirt,trim);
  limb(wrist,hand,3.2,2.25,skin[1],skin[2]);
  racket(hand,[rx,ry],bright);
  oval(ink,...hand,3.55);oval(skin[0],...hand,2.75);
  c.restore();
}

function shuttle(){
  const [x,y,q]=P(bird.x,bird.z,bird.h);
  const prev=trail[max(0,trail.length-3)]||bird,[u,v]=P(prev.x,prev.z,prev.h);
  const k=max(.78,q*S/65);
  const a=hypot(y-v,x-u)>.2?Math.atan2(y-v,x-u):.68;
  if(event.type==='rally'){
    for(let i=1;i<trail.length;i++){
      const f=i/trail.length,p=trail[i-1],b=trail[i];
      c.globalAlpha=f*f*.94;
      line(t-flash<.36?'#ffca60':'#ecfffa',k*(1+f*2),...xy(p.x,p.z,p.h),...xy(b.x,b.z,b.h));
    }
    c.globalAlpha=1;
  }
  if(t-flash<.135&&event.type==='rally'){
    const [px,py]=P(event.a.x,event.a.z,event.a.h),f=(t-flash)/.135;
    c.globalAlpha=1-f;
    for(let i=0;i<6;i++){
      const theta=1.047*i+flash,dx=k*cos(theta),dy=k*sin(theta);
      line('#fff7a9',2*k,px+dx*(7+15*f),py+dy*(7+15*f),px+dx*(15+9*f),py+dy*(15+9*f));
    }
    c.globalAlpha=1;
  }
  glow(x,y,k*16,'#ffeebf96');
  start(x,y,k,a);
  poly('#122746aa',3,0,-10,-5,-10,5);
  poly('#eaffff',0,-1,-10,-4.4,-8,0,-10,4.4,0,1);
  line('#98bbc4',.7,-9,-2,-3,0,-9,2);
  oval('#5b342d',0,0,3.7,3.4);oval('#fff6bd',0,0,3,2.7);box('#f67843',-3,-2.25,1.45,4.5);c.restore();
}
function draw(){
  if(document.hidden&&!N.EMBED)return;
  if(!base)layout();
  g.drawImage(base,0,0);
  g.lineCap='round';g.lineJoin='round';
  rail();board();
  for(const p of players)shade(p);
  oval('#182d418a',...xy(bird.x,bird.z),S*.088,S*.036);
  const depth=p=>portrait?p.x:p.z;
  let behind=true;
  for(const p of [...players].sort((a,b)=>depth(a)-depth(b))){
    if(behind&&depth(p)>0){net();behind=false;}
    athlete(p);
  }
  if(behind)net();
  shuttle();
  for(let i=0;i<34;i++){
    const f=t*.29+i*49.5;
    const x=W*noise(i*413)+18*sin(f),y=wall*(.29+.81*noise(i*49))+22*cos(f*.93);
    if(sin(f*2)>.2)oval('#fffcd589',x,y,min(1.55,S*.02));
  }
}
layout();
if(N.DEBUG)window.BD={draw,step:dt=>{advance(dt);draw();},state:()=>({t,players,bird,event,score,games,streak,counts,server:server.i})};
N.run({update:playback,draw});
})();
