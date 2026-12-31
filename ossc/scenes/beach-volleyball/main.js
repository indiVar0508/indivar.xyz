// Beach Volleyball
(() => {
'use strict';
const N = NightCity, {rr, ri, pick, chance, noise, fbm} = N;
const {sin, cos, PI, abs, round, floor, hypot, min, max} = Math;
const canvas = document.querySelector('#scene'), base = document.createElement('canvas');
let c, W, H, sea, shore, court, moonX, moonY, reach, depth, time = 0;
const moon = rr(.56,.66), altitude = rr(.52,.59), dusk = pick(['#98649a','#6365aa','#496db2']);
const kits = [pick(['#ff6058','#ff8052','#ff5481']),pick(['#24e1d6','#48beff','#55ecc1'])];
const skin = ['#ffcd91','#ee9867','#b96649','#ffb07a','#d67c53'];
const players = Array.from({length:6}, (_,i) => ({
  team:floor(i/3), role:i%3, skin:pick(skin), hair:pick(['#231932','#422038','#16152c','#8e4437']),
  pony:chance(.43), gait:rr(0,6), x:0,z:0, speed:0
}));
let ends = 1, score = [0,0], rally = 0, server = pick(players), flight, carrier = server, phase = 'serve';
let timer = .45, switchEnds = false;
const stats = {points:0,touches:0,spikes:0,longest:0};
const side = p => p.team ? ends : -ends;
const ball = {x:0,z:0,h:0};
const distance = (a,b) => hypot(a.x-b.x,(a.z-b.z)*75);
function aim(p,x,z) { p.goal = {x,z}; }
function formation() {
  for (const p of players) aim(p,side(p)*([43,113,153][p.role]+rr(-12,12)),[rr(-.3,.3),-.57,.53][p.role]);
}
formation();
aim(server,204*side(server),rr(-.7,.7));
for (const p of players) Object.assign(p,p.goal);
function hold() {
  Object.assign(ball,{x:carrier.x-side(carrier)*10,z:carrier.z,h:26});
}
hold();
const sand = [];
function spray(p) {
  for(let i=0;i<9;i++) sand.push({x:p.x,z:p.z,v:rr(-34,34),u:rr(14,56),age:0});
}
// Each leg has a contact point and a travel time. Solve the vertical launch
// speed for both, keeping gravity the same on digs, sets and hard hits.
const gravity = 184;
function fly(kind,p,x,z,h,duration) {
  carrier = null;
  phase = 'flight';
  const goal = {x,z,h};
  if(p) {
    aim(p,x+side(p)*(kind==='dive'?23:8),z);
    duration = max(duration,distance(p,p.goal)/165);
    for(const q of players) {
      if(q!==p && q.team===p.team && distance(q.goal,p.goal)<48)
        aim(q,side(q)*min(169,abs(p.goal.x)+36),z>0?-.57:.57);
    }
  }
  if(ball.x*x<0 && kind!=='roll') {
    const u = ball.x/(ball.x-x);
    const needed = 55-ball.h-(h-ball.h)*u;
    if(needed>0) duration = max(duration,Math.sqrt(2*needed/(gravity*u*(1-u))));
  }
  flight = {kind,p,start:{...ball},goal,duration,age:0};
}
function attack(p,hard) {
  const rivals = players.filter(q=>q.team!==p.team);
  const s = -side(p), z = rr(-.87,.87);
  if(hard && chance(.23)) {
    fly('block',rivals[0],s*9,ball.z,58,.32);
    return;
  }
  const x = s*(hard && chance(.2) ? rr(31,67) : rr(96,182));
  const target = {x,z};
  rivals.sort((a,b)=>distance(a,target)-distance(b,target));
  const q = rivals[0];
  const miss = chance(hard ? .31 : .09);
  const dive = hard && (miss || chance(.39));
  if(miss) {
    aim(q,x+s*29,z);
    fly('point',null,x,z,4,rr(.69,.95));
    flight.chaser = q;
  } else fly(dive?'dive':'pass',q,x,z,dive?9:23,hard?rr(.65,.93):rr(1.1,1.45));
}
function touch(p,kind) {
  p.follow = {kind,h:ball.h,at:time};
  stats.touches++;
  stats.longest = max(stats.longest,++rally);
  const team = players.filter(q=>q.team===p.team && q!==p);
  const s = side(p);
  if(kind==='pass' && chance(.12)) {
    N.log('Straight back over.');
    attack(p,false);
  } else if(kind==='pass'||kind==='dive') {
    const setter = team.find(q=>!q.role) || pick(team);
    fly('set',setter,s*rr(50,78),rr(-.46,.46),42,rr(1,1.32));
    if(kind==='dive') { spray(p); N.log('A diving save.'); }
  } else if(kind==='set') {
    const hitter = pick(team);
    fly('spike',hitter,s*rr(18,38),pick([-1,1])*rr(.34,.78),68,rr(1.13,1.51));
  } else {
    if(kind==='spike') stats.spikes++;
    if(kind==='block') N.log('Stopped at the net.');
    formation();
    attack(p,kind!=='serve' && chance(.84));
  }
  N.stats(stats);
}
function point() {
  spray(ball);
  const winners = players.filter(p=>side(p)*ball.x<0);
  server = pick(winners);
  score[server.team]++;
  stats.points++;
  N.stats(stats);
  N.log('Point! '+score.join(' – '));
  if(max(...score)>=21 && abs(score[0]-score[1])>=2) {
    N.log('Game! Another round on the beach.');
    score = [0,0];
  }
  switchEnds = stats.points%7===0;
  rally = 0;
  const s = Math.sign(ball.x);
  fly('bounce',null,ball.x-s*15,ball.z*.94,4,.63);
}
function arrive() {
  const {kind,p} = flight;
  if(flight.chaser) flight.chaser.follow = {kind,h:4,at:time};
  if(kind==='toss') touch(server,'serve');
  else if(kind==='point') point();
  else if(kind==='bounce') {
    carrier = players.filter(q=>side(q)*ball.x>0).sort((a,b)=>distance(a,ball)-distance(b,ball))[0];
    aim(carrier,ball.x,ball.z);
    phase = 'fetch';
  } else if(kind==='roll') {
    carrier = server;
    phase = 'pickup';
    timer = .45;
  }
  else touch(p,kind);
}
function returnToCourt() {
    if(switchEnds) {
      phase = 'around';
      for(const q of players) aim(q,side(q)*(28+q.role*47),side(q)*1.18);
      N.log('Changing ends.');
    } else ready();
}
function ready() {
  formation();
  aim(server,204*side(server),rr(-.68,.68));
  phase = 'ready';
  timer = .6;
}
function game(dt) {
  for(const p of players) {
    const d = distance(p,p.goal);
    const landing = p.follow && time-p.follow.at<.13 && p.follow.kind!=='serve';
    const step = landing ? 0 : min(d,dt*(phase==='flight'?168:92));
    p.speed = step/dt;
    p.gait += step*.19;
    if(step) {
      p.x += (p.goal.x-p.x)*step/d;
      p.z += (p.goal.z-p.z)*step/d;
    }
  }
  if(phase==='flight') {
    const f = flight, u = min(1,(f.age+=dt)/f.duration);
    for(const key of ['x','z','h']) ball[key] = f.start[key]+(f.goal[key]-f.start[key])*u;
    if(f.kind!=='roll') ball.h += gravity*.5*f.duration**2*u*(1-u);
    if(u===1) {
      if(N.DEBUG && f.p) console.assert(distance(f.p,f.p.goal)<.1, 'Late contact', f.kind);
      arrive();
    }
  } else if(phase==='fetch') {
    if(distance(carrier,carrier.goal)<.01) {
      aim(server,side(server)*65,0);
      fly('roll',null,side(server)*55,0,4,max(1.1,distance(server,server.goal)/90));
    }
  } else {
    hold();
    if(phase==='pickup') {
      timer-=dt;
      ball.h=26-22*max(0,timer/.45);
      if(timer<=0) returnToCourt();
    }
    if(phase==='serve' && (timer-=dt)<=0) fly('toss',server,server.x-side(server)*8,server.z,45,.59);
    if(phase==='ready' && !server.speed) phase='serve';
    if((phase==='around'||phase==='cross') && players.every(p=>!p.speed)) {
      if(phase==='cross') ready();
      else {
        ends *= -1;
        for(const p of players) aim(p,side(p)*(122-p.role*47),p.z);
        phase='cross';
      }
    }
  }
  for(let i=sand.length-1;i>=0;i--) if((sand[i].age+=dt)*90>sand[i].u) sand.splice(i,1);
}

const ink='#11122e', cream='#fff6cf';
function box(x,y,w,h,color) {
  c.fillStyle=color;
  c.fillRect(round(x),round(y),round(w),round(h));
}
function oval(x,y,w,h,color) {
  c.fillStyle=color;
  c.beginPath();
  c.ellipse(round(x),round(y),w,h,0,0,PI*2);
  c.fill();
}
function line(x,y,a,b,color,size=1) {
  c.strokeStyle=color;
  c.lineWidth=size;
  c.beginPath();
  c.moveTo(round(x)+.5,round(y)+.5);
  c.lineTo(round(a)+.5,round(b)+.5);
  c.stroke();
}
function glow(x,y,r,color) {
  const g=c.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,color); g.addColorStop(1,'transparent');
  box(x-r,y-r,r*2,r*2,g);
}
function band(y,end,...colors) {
  const g=c.createLinearGradient(0,y,0,end);
  colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));
  box(0,y,W,end-y,g);
}
const X=(x,z)=>W/2+reach*(x*(1+.105*z)+z*21);
const Y=z=>court+z*depth;
function layout() {
  const scale=max(500/innerWidth,360/innerHeight);
  W=canvas.width=base.width=min(1600,round(innerWidth*scale));
  H=canvas.height=base.height=min(1600,round(innerHeight*scale));
  canvas.style.width='100%'; canvas.style.height='100%';
  sea=round(H*.365); shore=round(H*.556); court=round(H*.758);
  reach=min(1.58,W/530); depth=min(H*.153,112);
  moonX=round(moon*W); moonY=round(altitude*sea);
  c=base.getContext('2d');
  const rand=N.sfc32(...N.cyrb128(N.seed+' coast'));
  band(0,sea,'#070b2c','#172564','#3753a2',dusk,'#ef93ac');
  for(let i=0;i<W*sea/300;i++) {
    const x=rand()*W,y=rand()*sea;
    box(x,y,1,1,rand()<.6?'#adcaff88':cream);
    if(i%23===0) {
      box(x-2,y,5,1,'#c5eaff80'); box(x,y-2,1,5,'#c5eaff80');
      glow(x,y,6,'#84ddff77');
    }
  }
  const r=min(43,sea*.181);
  glow(moonX,moonY,r*4,'#69caffbb');
  glow(moonX,moonY,r*1.8,'#c0ffffcc');
  oval(moonX,moonY,r,r,'#ffffe7');
  for(let i=0;i<56;i++) {
    const a=rand()*6.28,d=r*Math.sqrt(rand())*.82;
    oval(moonX+cos(a)*d,moonY+sin(a)*d,rand()*r*.18,rand()*r*.14,'#94cddd35');
  }
  for(let i=0;i<23;i++) {
    const x=rand()*W,y=sea*(.68+rand()*.31);
    for(let j=0;j<8;j++) box(x+rand()*62-31,y+rand()*6,rand()*70,rand()*3,'#44367855');
    box(x,y+7,rand()*60,1,'#ffadbb88');
  }
  band(sea,shore,'#172e70','#235cac','#1885ac','#34b5bc','#70caca');
  for(let x=0;x<W;x++) {
    const h=max(0,(.4-x/W)*100,(x/W-.76)*180)*(.33+fbm(x*.043));
    box(x,sea-h,1,h+1,'#373870');
    if(x>W*.8) box(x,sea-h*.68,1,h*.68+2,ink);
  }
  for(let x=0;x<W*.37;) {
    const w=3+floor(rand()*9),h=round((.41-x/W)*rand()*83)+2;
    box(x,sea-h,w,h,'#1c204d');
    for(let j=2;j<h;j+=3) for(let k=1;k<w;k+=3)
      if(rand()<.53) box(x+k,sea-j,1,1,rand()<.72?'#ffbe83':'#82e2ff');
    x+=w+1;
  }
  for(let i=0;i<125;i++) {
    const x=rand()*W*.39;
    box(x,sea,2,1,cream);
    box(x,sea+2,1,rand()*12,'#ffb66d55');
  }
  const lx=W*.865;
  for(let j=0;j<30;j++) box(lx-3-j*.065,sea-39+j,6+j*.13,1,j%14<7?'#ffe2bc':'#dc4860');
  box(lx-6,sea-42,12,3,ink); box(lx-4,sea-48,8,6,cream);
  box(lx-5,sea-50,10,2,ink); box(lx-2,sea-53,4,3,ink);
  band(shore-5,H,'#6387aa','#c58694','#cb887f','#88516e','#372849');
  for(const s of [-1,1]) glow(W/2+s*180*reach,court,180,'#ffc16eb5');
  for(let i=0;i<W*(H-shore)/17;i++) {
    const x=rand()*W,y=shore+rand()*(H-shore);
    box(x,y,rand()*3+1,1,rand()<.5?'#58284833':'#ffc58c57');
  }
  for(const s of [-1,1]) {
    line(X(-196,s),Y(s),X(196,s),Y(s),'#ffdeb0',2);
    line(X(196*s,-1),Y(-1),X(196*s,1),Y(1),'#ffdeb0',2);
    line(X(0,s*1.05),Y(s*1.05),X(0,s*1.05)-32,Y(s*1.05)+6,'#39173866',4);
  }
  c=canvas.getContext('2d');
  draw();
}
function palm(s) {
  const edge=s===1?0:W;
  const x=edge+s*min(60,W*.08),y=sea*.46;
  for(let j=0;j<shore-y+26;j++) {
    const t=j/(shore-y+26),a=x-s*(t*.46+t*t*.54)*53;
    box(a-4-j*.02,y+j,8+j*.04,1,j%9===0?'#282045':ink);
    box(a+s*(3+j*.015),y+j,2,1,'#a4525c');
  }
  for(let i=-4;i<=4;i++) {
    const dx=(i+.23)*23*s,dy=-114+abs(i)*23;
    for(let j=0;j<34;j++) {
      const u=j/34, a=x+dx*u, b=y+dy*u+u*u*(83+24*sin(i*12)+5*sin(time+i));
      const l=(.45+noise(j*5+i*71))*sin(PI*u)*19;
      line(a,b,a+dx*.10-l*s*.23,b+l,ink,3);
      if(j%4===0) line(a,b,a+dx*.06,b+l*.6,'#20214a');
    }
  }
}
function water() {
  const lx=W*.865, ly=sea-45, beam=cos(time*.68);
  c.fillStyle='#fff0b622'; c.beginPath(); c.moveTo(lx,ly);
  c.lineTo(lx+beam*135,ly-13); c.lineTo(lx+beam*135,ly+5); c.fill();
  glow(lx,ly,13+6*beam,'#ffbf63');
  const ship=(time*3+W*.45)%(W+40)-20;
  box(ship,sea-2,16,3,ink); box(ship+4,sea-5,6,3,'#735582');
  box(ship+6,sea-4,3,1,cream); box(ship+13,sea-2,1,1,'#ff704a');
  for(let i=0;i<W*1.6;i++) {
    const t=noise(i*3.37), y=sea+2+t*(shore-sea-8);
    const x=noise(i*7.71)*W+sin(i+time)*4;
    box(x,y,2+noise(i)*14,1,sin(i+time*2)>0?'#b9fafa42':'#10195542');
  }
  for(let i=0;i<230;i++) {
    const t=noise(i*7.37), y=sea+1+t*(shore-sea-4);
    const x=moonX+(noise(i*3.49)-.5)*(31+104*t)+sin(i+time*2)*6;
    box(x-4,y,6+5*cos(i+time*3),1,abs(x-moonX)<13?'#fffbe2':'#bdffff9a');
  }
  for(let x=0;x<W;x+=2) {
    const d=sin(x*.033+time)*2+fbm(x*.12-time)*4;
    const y=shore-4+d+sin(time*1.7+x*.01)*3;
    box(x,y-5,2,7,'#61c4ca'); box(x,y,2,2,'#e0ffff');
    box(x,y-13+3*sin(time+x*.023),2,1,'#befafaab');
  }
}
const walkers=[];
function stroll(kind,x,dir=pick([-1,1])) {
  walkers.push({kind,x:x??(dir>0?-.12:1.12),dir,speed:rr(.018,.031)*(kind==='jogger'?2:1),
    shirt:pick(['#ffc35c','#ff727b','#76eeec','#ddd0ff']),stride:0,stop:rr(.26,.74),wait:rr(2,7)});
}
stroll('couple',.27,1);
stroll('dog',.74,-1);
let next=rr(6,14);
function update(dt) {

  time+=dt;
  game(dt);
  if((next-=dt)<0) {
    stroll(pick(['couple','dog','jogger','solo']));
    next=rr(10,24);
  }
  for(let i=walkers.length-1;i>=0;i--) {
    const w=walkers[i];
    if(w.kind==='couple' && (w.x-w.stop)*w.dir>0 && w.wait>0) w.wait-=dt;
    else { w.x+=w.dir*w.speed*dt; w.stride+=w.speed*dt*232; }
    if(w.x>1.13 || w.x<-.13) walkers.splice(i,1);
  }
}
function promenade() {
  for(const w of walkers) {
    const x=w.x*W,y=shore+(w.dir>0?10:15),s=w.dir;
    for(let i=0;i<=(w.kind==='couple'?1:0);i++) {
      const a=x+i*10,b=y-i*2,step=sin(w.stride+i)*3;
      oval(a,b,6,1,'#28234777');
      for(const k of [-1,1]) {
        line(a,b-7,a+k*step,b,ink,2);
        line(a,b-12,a-k*step,b-7,'#633752',2);
      }
      box(a-2,b-14,5,7,i?'#eb737a':w.shirt);
      box(a-2,b-18,5,5,'#b86e5e');box(a-2,b-19,5,3,ink);
    }
    if(w.kind==='dog') {
      const a=x+s*(17+sin(time)*4);
      line(x,y-8,a,y-4,ink);
      box(a-4,y-5,9,4,'#582f43');box(a+3*s-2,y-8,5,5,'#582f43');
      line(a-3*s,y-4,a-6*s,y-7+sin(time*6)*2,ink,2);
      for(const k of [-1,1]) line(a+3*k,y-2,a+(3+sin(w.stride*2))*k,y,ink,2);
    }
  }
}
function lights() {
  for(const s of [-1,1]) {
    palm(s);
    const edge=s===1?0:W;
    let last=-10;
    for(let i=0;i<=24;i++) {
      const x=edge+s*i*W/48,y=-10+sin(i*PI/24)*min(48,H*.114);
      line(x-s*W/48,last,x,y,ink);
      if(i%2 && y>0) {
        line(x,y,x,y+5,ink,2);
        glow(x,y+6,14+sin(time*2+i),'#ff9e39cb');
        oval(x,y+6,2.4,3,cream);
      }
      last=y;
    }
  }
}
function net() {
  const a=X(0,-1.07),b=X(0,1.07),top=Y(-1.07),bottom=Y(1.07);
  for(let h=24;h<48;h+=4) line(a,top-h,b,bottom-h,'#21203baa');
  for(let i=0;i<=30;i++) {
    const t=i/30,x=a+(b-a)*t,y=top+(bottom-top)*t;
    line(x,y-48,x,y-24,'#191c3677');
  }
  line(a,top-48,b,bottom-48,cream,2);
  line(a,top-24,b,bottom-24,'#ffb88b');
  for(const z of [-1.07,1.07]) {
    const x=X(0,z),y=Y(z);
    box(x-3,y-60,6,61,ink); box(x-2,y-59,3,58,'#ff813b');
    box(x-3,y-60,6,4,cream); box(x-2,y-31,4,14,'#db3d52');
  }
}
function player(p) {
  const s=-side(p), f=phase==='flight'?flight:null;
  const incoming=f && (f.p===p || f.chaser===p);
  const follow=p.follow && time-p.follow.at<.38;
  const left=follow ? time-p.follow.at : incoming ? f.duration-f.age : 10;
  const action=follow ? p.follow.kind : incoming ? f.kind : '';
  const jump=action==='spike'||action==='block';
  const dive=action==='dive'||action==='point';
  const up=jump?max(0,1-(left/.38)**2)*(action==='block'?12:21):0;
  const reachHand=action?max(0,1-left/.35):0;
  const run=min(1,p.speed/75),stride=sin(p.gait)*run;
  const x=X(p.x,p.z),y=Y(p.z);
  oval(x-s*4,y,14,3,'#441e46aa');
  c.save();c.translate(round(x),round(y-up)); c.scale(s,1);
  const lifting=carrier===p && phase==='pickup';
  const crouch=lifting?timer*30:dive?reachHand*14:action==='pass'?reachHand*6:1+sin(time*3+p.gait);
  const hip=-18+crouch, lean=3+run*2+(dive?reachHand*10:0);
  function limb(a,b,d,e,g,h,color) {
    for(const width of [6,4]) {
      const tint=width===6?ink:color;
      line(a,b,d,e,tint,width);line(d,e,g,h,tint,width);
    }
  }
  c.lineCap='round';
  for(const k of [-1,1]) {
    const foot=k*(7+stride*6)-up*.35;
    limb(0,hip,4+k*(5+stride*4),hip*.48,foot,-2-up*.21,p.skin);
    line(foot,-2-up*.21,foot+3,-2-up*.21,p.skin,3);
    line(0,hip-1,3+k*4,hip+4,ink,7);
  }
  line(0,hip,lean,hip-11,ink,13);
  line(0,hip-2,lean,hip-11,kits[p.team],11);
  line(-3,hip-3,lean-3,hip-11,'#ffffff73',2);
  box(lean-1,hip-11,2,5,cream);
  const head=hip-18;
  oval(lean,head,6,6,ink);oval(lean+1,head,5,5,p.skin);
  box(lean+5,head,2,2,p.skin);box(lean+3,head-1,1,2,ink);
  box(lean-5,head-6,10,4,p.hair);box(lean-5,head-4,4,6,p.hair);
  box(lean-3,head-7,5,2,p.hair);
  if(p.pony) oval(lean-7,head-2+stride*2,3,5,p.hair);
  box(lean-5,head-4,10,1,kits[p.team]);
  for(const k of [1,-1]) {
    let hand=lean+9+k*(3-stride*6),height=hip-6+k*stride*3;
    if(carrier===p && phase!=='fetch') { hand=10*reach; height=-ball.h+1; }
    if(action) {
      hand+=( (dive?23:8)*reach+k*2-hand)*reachHand;
      const target=follow?p.follow.h:f.goal.h;
      height+=(up-target+3-height)*reachHand;
    }
    limb(lean+k*3,hip-10,(hand+lean)/2+k*3,(height+hip-10)/2+4,hand,height,p.skin);
  }
  c.restore();
}
function sideline() {
  const x=W*.21,y=(H+Y(1))/2;
  oval(x,y+3,39,6,'#37183688');
  box(x-32,y-4,64,10,'#c03558');
  for(const a of [-29,-25,24,28]) box(x+a,y-4,2,10,cream);
  for(const k of [-1,1]) {
    const a=x+9*k,b=y+sin(time*2+k);
    line(a,y-9,a+k*10,y+2,ink,4);
    oval(a,y-4,7,8,k===1?'#3ebcc4':'#f99748');
    oval(a,b-16,6,6,'#bb6b52');
    oval(a-k,b-17,6,6,ink);
    if(k===1) oval(a,b-22,3,3,ink);
  }
  const a=W*.79;
  for(const k of [-1,1]) {
    box(a+k*11-10,y-13,20,17,ink);
    box(a+k*11-10,y-13,20,2,kits[side(players[0])===k?0:1]);
    const value=score[side(players[0])===k?0:1];
    const digits=[0x7b6f,0x2492,0x73e7,0x73cf,0x5bc9,0x79cf,0x79ef,0x7249,0x7bef,0x7bcf];
    for(let j=0;j<2;j++) {
      const bits=digits[j?value%10:floor(value/10)%10];
      for(let i=0;i<15;i++) if(bits&(1<<(14-i))) box(a+k*11-7+j*8+(i%3)*2,y-9+floor(i/3)*2,2,2,cream);
    }
  }
}
function draw() {
  c.drawImage(base,0,0);
  water(); promenade(); lights();
  for(const p of sand) box(X(p.x+p.v*p.age,p.z),Y(p.z)-p.age*(p.u-90*p.age),2,1,'#ffdc98');
  for(const p of [...players].sort((a,b)=>a.z-b.z)) player(p);
  net();
  sideline();
  const x=X(ball.x,ball.z),y=Y(ball.z);
  oval(x,y,5,2,'#311d4888');
  c.save(); c.translate(round(x),round(y-ball.h)); c.rotate(time*5);
  oval(0,0,6,6,ink);oval(0,0,5,5,'#ffdb39');
  for(let i=0;i<3;i++) {
    c.rotate(PI*2/3);
    line(0,0,2,4,'#275eb4',2);line(0,0,4,-1,cream,2);
  }
  c.restore();
}
layout();
addEventListener('resize',layout);
N.stats(stats);
if(N.DEBUG) window.BV = {
  pause(){N.paused=true;}, resume(){N.paused=false;}, draw,
  state:()=>({phase,ball,players,score,stats,walkers,ends,action:phase==='flight'?flight.kind:phase}),
  step(seconds) {
    for(let t=0;t<seconds;t+=1/90) update(min(1/90,seconds-t));
    draw();
  }
};
N.run({update,draw,step:1/90});
})();
