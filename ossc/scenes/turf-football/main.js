// Six-a-side, with live side boards and open goal lines.
(() => {
'use strict';
const N = NightCity, {rr, pick, chance, expo, noise} = N;
const {sin, cos, PI, hypot, abs, min, max, round, floor, sign} = Math;
const clamp = (v,limit) => min(limit,max(-limit,v));
const dist = (a,b) => hypot(a.x-b.x,a.y-b.y);
const kits = [pick(['#ff4646','#ff632a','#ff3575']),pick(['#26caff','#57f9ff','#6faaff'])];
const score = [0,0], stats = {passes:0,completed:0,corners:0,shots:0,saves:0,goals:0};
const ball = {x:0,y:0,z:0,vx:0,vy:0,vz:0};
const players = [];
for(const team of [0,1]) {
  const dir = team ? -1 : 1;
  for(const [role,x,y] of [[0,-22,0],[1,-14,-6],[2,-14,6],[3,-7,-10],[4,-7,10],[5,-1,0]]) {
    players.push({team,dir,role,x:x*dir,y,vx:0,vy:0,gait:rr(0,6),pace:rr(5.7,7.4),
      shirt:role?kits[team]:team?'#ed85ff':'#ffe047',face:dir,
      skin:pick(['#ffc38c','#99513c','#f39c69','#c97650']),hair:pick(['#121029','#321b28','#462c33','#181935','#ffb15c']),
      cut:pick([0,0,1,2,3]),kick:0,dive:0,stop:0,run:0,turn:dir,received:0,feint:0});
  }
}
let fetching=null, intended=null, meeting=null, restart=null, celebration=null;
const slowdown=5.4; // Rolling resistance in metres per second squared.
const trail=[];
let spin=0, nextTouch=0;
const gaitRate=2.32;
const clearance=.54; // Ball radius plus the player's planted leg, in metres.
let time=0, owner=pick([players[5],players[11]]), last=owner, decision=.55;
let flight=0, shot=false, goalPause=0, train=rr(0,6), crossing=rr(9,15), trainDir=pick([-1,1]);
const nearest = (team,point,except) => {
  let best, gap=Infinity;
  for(const p of players) {
    if(p.team!==team || !p.role || p===except) continue;
    const d=dist(p,point);
    if(d<gap) { best=p; gap=d; }
  }
  return best;
};
function possess(p) {
  owner=p;
  if(p===intended) {stats.completed++; N.stats(stats);}
  p.received=time;
  nextTouch=0;
  intended=null;
  p.feint=pick([-1,1])*rr(.6,1.9);
  decision=p.role?rr(.55,1.65):rr(1.12,1.83);
  shot=false;
  // A first touch takes pace off the ball without dropping it out of the air.
  ball.vx*=.22;
  ball.vy*=.22;
  ball.vz=min(0,ball.vz*.35);
  p.stop=.25;
}
function kick(p,x,y,speed,lift) {
  const d=max(.01,hypot(x-ball.x,y-ball.y));
  ball.vx=(x-ball.x)*speed/d;
  ball.vy=(y-ball.y)*speed/d;
  flight=0;
  ball.vz=lift;
  p.kick=.28;
  p.strikeX=ball.vx/speed;
  p.strikeY=ball.vy/speed;
  p.face=sign(ball.vx)||p.dir;
  last=p;
  owner=null;
}
function pass(p,q,x,y,loft) {
  intended=q;
  stats.passes++;
  N.stats(stats);
  const distance=hypot(x-ball.x,y-ball.y);
  const arrival=rr(3.5,6.5)+min(distance*.11,2.6);
  const speed=Math.sqrt(arrival**2+2*slowdown*distance);
  // The receiver and the kick use the same destination and arrival time.
  const duration=2*distance/(speed+arrival);
  meeting={x,y,duration};
  kick(p,x,y,speed,loft?min(6.9,4.9*duration):0);
}
function play(p,firstTime=false) {
  const range=24-p.x*p.dir;
  const wide=abs(p.y)>max(4,range*.75);
  if(firstTime || (p.role && !wide && (range<7 || (range<15 && chance(.62)) || (range<21 && chance(.13))))) {
    shot=true;
    stats.shots++;
    const target=pick([-1,1])*rr(1.36,2.91);
    kick(p,24*p.dir,target,rr(19,27),rr(2,5.8));
    N.log(firstTime?'First-time shot from the corner!':range>16?'A shot from distance.':'A strike at goal.');
    N.stats(stats);
  } else {
    // Look along the passing lane as well as at the space around the runner.
    let rank=-Infinity, loft=false, targetX,targetY;
    const cross=wide && range<12;
    for(const q of players) {
      if(q.team!==p.team || q===p || !q.role) continue;
      const d=dist(p,q);
      if(d<.1) continue;
      const through=q.role>=3 && chance(.41) && !cross;
      const lead=min(.68,d*.052);
      const x=clamp(q.x+q.vx*lead+(through?min(3,d*.22)*p.dir:0),21.8);
      const y=clamp(q.y+q.vy*lead,12.8);
      let gap=6;
      for(const rival of players) {
        if(rival.team===p.team) continue;
        let dx=x-ball.x,dy=y-ball.y;
  if(owner) {
    // On a reversal, use the outside of the boot to bring the ball around.
    const rx=ball.x-owner.x,ry=ball.y-owner.y;
    if(rx*(x-owner.x)+ry*(y-owner.y)<0) {
      const side=sign(rx*dy-ry*dx)||owner.dir;
      dx=-side*ry;
      dy=side*rx;
    }
  }
        const t=max(0,min(1,((rival.x-ball.x)*dx+(rival.y-ball.y)*dy)/(dx*dx+dy*dy||1)));
        gap=min(gap,hypot(rival.x-ball.x-t*dx,rival.y-ball.y-t*dy));
      }
      const space=min(6,dist(q,nearest(1-p.team,q)));
      const progress=(x-p.x)*p.dir;
      const value=space*.72+min(progress,14)*.33-abs(d-12)*.31+min(gap,3)*1.7+
        (cross&&abs(y)<6?5:0)+rr(-2.4,2.4);
      if(value>rank) {
        rank=value;
        intended=q;
        targetX=x;
        targetY=y;
        loft=(cross || gap<1.6 || !p.role) && d>10;
      }
    }
    pass(p,intended,targetX,targetY,loft);
    if(loft) N.log(cross?'A cross into the box.':'Lifted over the press.');
  }
}
// The last touch decides the restart. The taker retrieves the same ball.
function out() {
  const s=sign(ball.x), lane=sign(ball.y)||1;
  ball.x=s*24;
  ball.vx=ball.vy=0;
  intended=null;
  shot=false;
  if(last.dir===s) {
    fetching=players[s>0?6:0];
    N.log('Wide. Goal kick.');
    return;
  }
  const team=1-last.team;
  const spot={x:23.10*s,y:13.65*lane};
  const taker=nearest(team,spot);
  const runners=players.filter(q=>q.team===team && q.role && q!==taker).reverse();
  restart={spot,taker,s,lane,runners,phase:'collect',wait:rr(.45,1.05),
    route:pick(['short','near','far','cutback']),start:time};
  stats.corners++;
  N.stats(stats);
  N.log('Corner kick.');
}
function corner(dt) {
  const r=restart, p=r.taker;
  if(r.phase==='collect') {
    if(dist(p,ball)<1.1) r.phase='carry';
    return;
  }
  const d=hypot(p.x-r.spot.x,p.y-r.lane*12.9);
  if(r.phase==='carry') {
    guide(p.x+.24*r.s,p.y+.75*r.lane,dt);
    if(d<.32) r.phase='place';
    return;
  }
  guide(r.spot.x,r.spot.y,dt);
  if((r.wait-=dt)>0) return;
  const short=r.route==='short', far=r.route==='far';
  const q=r.runners[short?2:far?1:0];
  const x=r.s*((short?17:far?19:r.route==='near'?20:14)+rr(-.8,.8));
  const y=r.lane*((short?11:far?-3:r.route==='near'?2:0)+rr(-.6,.6));
  pass(p,q,x,y,far||r.route==='near');
  meeting.fromCorner=!short;
  N.log({short:'A short corner.',near:'Cross to the near post.',far:'Floated to the back post.',cutback:'Low cutback to the edge of the box.'}[r.route]);
  restart=null;
}
function move(p,press,receiver,dt) {
  const s=p.dir, attack=(owner||last).team===p.team, lane=p.role%2?-1:1;
  let x,y,pace=p.pace;
  if(p===fetching) {
    x=ball.x;
    y=ball.y;
  } else if(restart && p.role) {
    const r=restart;
    if(p===r.taker) {
      const collect=r.phase==='collect';
      x=collect?ball.x:r.spot.x;
      y=collect?ball.y:r.lane*12.9;
    } else if(s===r.s) {
      const i=r.runners.indexOf(p);
      x=s*[16,17,14,4][i];
      y=r.lane*[3,-5,10,-1][i];
      if(r.phase==='place' && i<2) x+=s*3;
    } else {
      x=r.s*[0,20,19,17,14,7][p.role];
      y=r.lane*[0,2,-3,8,-6,0][p.role];
    }
  } else if(!p.role) {
    x=-s*(22.2+clamp(-s*ball.x/17,1));
    y=clamp(ball.y*.28,2);
    if(owner===p) x=-20*s;
    if(shot && ball.vx*s<0 && abs(ball.x+s*24)<5.3) {
      const aim=clamp(ball.y+ball.vy*(-24*s-ball.x)/ball.vx,3.5);
      if(abs(p.y-aim)>.92 && !p.dive) {
        p.dive=.74;
        p.reach=sign(aim-p.y);
      }
      y=aim;
      pace=4.8;
    }
  } else if(goalPause>0 && p.team===celebration.team) {
    const f=celebration;
    const i=f.group.indexOf(p);
    if(i>=0) {
      x=f.x-s*(i?1.7:0);
      y=f.y+(i===1?1.6:i===2?-1.6:0);
      if(i===0 && f.style==='slide' && time-f.at>1) pace*=max(0,2-(time-f.at));
    } else {
      x=6*s; y=lane*6;
    }
  } else if(goalPause>0 || fetching) {
    x=(p.role<3?-12:p.role<5?-5:-1)*s;
    y=p.role===5?0:lane*(p.role<3?5:9);
  } else if(owner===p) {
    const evade=dist(press,p)<4 && time-p.received<.75;
    x=p.x+4*s;
    y=p.y*.83+(evade?p.feint*2.3:p.feint);
    pace*=evade?.9:.75;
  } else if(p===press && owner?.role===0) {
    x=12*s;
    y=ball.y;
  } else if(p===intended && flight<meeting.duration) {
    x=meeting.x;
    y=meeting.y;
    pace=min(pace,dist(p,meeting)/max(.08,meeting.duration-flight-.15));
  } else if(p===press || p===receiver) {
    const lead=p===receiver?min(.62,dist(p,ball)/22):.13;
    x=ball.x+ball.vx*lead;
    y=ball.y+ball.vy*lead;
  } else {
    const front=p.role===5, wing=p.role===3||p.role===4;
    const push=ball.x*s;
    const overlap=wing && attack && lane*ball.y<2;
    const depth=front?10:wing?0:-10;
    x=(push*.52+depth+(attack?3:-3)+(overlap?4:0)+sin(time*.84+p.role)*2)*s;
    y=(front?0:lane*(wing?10:5))+ball.y*.24+sin(time*.91+p.role*4+p.team*3)*2.15;
    if(attack && push>10 && (front || overlap)) {
      x=s*(17+2*sin(time+p.role));
      y=(front?1:-1)*sign(ball.y)*3;
    }
    if(!attack && p.role<3) {
      const runner=players[(1-p.team)*6+(lane*ball.y>0?5:3+p.role%2)];
      x=min(s*x,s*runner.x-2)*s;
      y=y*.52+runner.y*.48;
    }
  }
  let dx=clamp(x,23.5)-p.x,dy=clamp(y,13.5)-p.y;
  for(const q of players) {
    if(q===p || fetching===p || restart?.taker===p) continue;
    const d=dist(p,q);
    const space=p.team===q.team?3.2:1.6;
    if(d<space && d>.01) {
      dx+=(p.x-q.x)*(space-d)/d;
      dy+=(p.y-q.y)*(space-d)/d;
    }
  }
  const factor=min(restart?.taker===p?7:4,pace/max(.01,hypot(dx,dy)));
  p.vx+=(dx*factor-p.vx)*min(1,dt*11);
  p.vy+=(dy*factor-p.vy)*min(1,dt*11);
  p.x=clamp(p.x+p.vx*dt,23.6);
  p.y=clamp(p.y+p.vy*dt,13.6);
  p.gait+=hypot(p.vx,p.vy)*dt*gaitRate;
  p.run+=(min(1,hypot(p.vx,p.vy)/5)-p.run)*dt*12;
  p.kick=max(0,p.kick-dt);
  p.dive=max(0,p.dive-dt);
  p.stop=max(0,p.stop-dt);
  // Hold the last facing through tiny changes of direction.
  const dxLook=p.kick?p.strikeX:p.run>.46?p.vx:ball.x-p.x;
  const dyLook=p.kick?p.strikeY:p.run>.46?p.vy:ball.y-p.y;
  if(abs(dxLook)>(p.kick?.35:1.05)) p.face=sign(dxLook);
  if(abs(dyLook)>(p.kick?.35:1.05)) p.turn=sign(dyLook);
}
function gravity(dt) {
  if(!ball.z && !ball.vz) return;
  ball.vz-=9.81*dt;
  ball.z+=ball.vz*dt;
  if(ball.z<=0) {
    ball.z=0;
    ball.vz=ball.vz<-1.65?-ball.vz*.32:0;
  }
}
function guide(x,y,dt) {
  // Damped foot control limits both acceleration and the speed of a trap.
  let dx=x-ball.x,dy=y-ball.y;
  if(owner) {
    // On a reversal, use the outside of the boot to bring the ball around.
    const rx=ball.x-owner.x,ry=ball.y-owner.y;
    if(rx*(x-owner.x)+ry*(y-owner.y)<0) {
      const side=sign(rx*dy-ry*dx)||owner.dir;
      dx=-side*ry;
      dy=side*rx;
    }
  }
  const gain=min(19,10/max(.01,hypot(dx,dy)));
  ball.vx+=(dx*gain-ball.vx)*dt*24;
  ball.vy+=(dy*gain-ball.vy)*dt*24;
  ball.x=clamp(ball.x+ball.vx*dt,23.99);
  ball.y=clamp(ball.y+ball.vy*dt,13.99);
}
function roll(dt) {
  const speed=hypot(ball.vx,ball.vy);
  const decay=max(0,1-slowdown*dt/max(.01,speed));
  ball.x+=ball.vx*dt*(1+decay)/2;
  ball.y+=ball.vy*dt*(1+decay)/2;
  ball.vx*=decay;
  ball.vy*=decay;
  return speed;
}
function dribble(p,press,dt) {
  if(!p.role) {
    const forward=p.dir*max(2,p.vx*p.dir);
    const scale=.58/hypot(forward,p.vy);
    guide(p.x+scale*forward+p.vx*.05,p.y+scale*p.vy+p.vy*.05,dt);
    return;
  }
  const speed=hypot(p.vx,p.vy);
  const dx=speed>1?p.vx/speed:p.dir, dy=speed>1?p.vy/speed:0;
  const gapX=ball.x-p.x, gapY=ball.y-p.y;
  const ahead=dx*gapX+dy*gapY, across=dx*gapY-dy*gapX;

  // Each peak of sin(gait) is a forward boot. After a trap or sharp
  // turn, settle the ball on the side of the next boot before pushing.
  const contact=PI/2+Math.floor((p.gait-PI/2)/PI)*PI;
  if(speed<2 || time-p.received<.12 || ball.z>.1 ||
     ahead<.38 || ahead>1.26 || abs(across)>.72 || decision<.12) {
    nextTouch=0;
  } else if(!nextTouch && p.gait-contact<speed*dt*gaitRate) {
    nextTouch=contact;
  }
  if(!nextTouch) {
    const side=-sin(contact)*.34;
    guide(p.x+.74*dx-side*dy+p.vx*.05,p.y+.74*dy+side*dx+p.vy*.05,dt);
    return;
  }

  // In space there's time for two steps between touches. Under pressure
  // use alternating boots and keep the ball close.
  if(p.gait>=nextTouch) {
    nextTouch+=dist(p,press)<3.4?PI:2*PI;
    if(N.DEBUG) console.assert(abs(sin(p.gait))>.94, 'Touch between strides');
    const travel=(nextTouch-p.gait)/gaitRate;
    const duration=travel/speed;
    const side=sin(nextTouch)*.34;
    const x=(travel+.72)*dx-side*dy-gapX;
    const y=(travel+.72)*dy+side*dx-gapY;
    const rate=1/duration+slowdown*duration/(2*max(.01,hypot(x,y)));
    ball.vx=x*rate;
    ball.vy=y*rate;
  }
  roll(dt);
  ball.x=clamp(ball.x,23.99);
  ball.y=clamp(ball.y,13.99);
}
function loose(dt) {
  flight+=dt;
  const speed=roll(dt);
  if(abs(ball.x)>=24 && abs(ball.y)<2.65 && ball.z<2.3) {
    const team=ball.x>0?0:1;
    score[team]++;
    stats.goals++;
    N.stats(stats);
    N.log('Goal! '+score.join(' – '));
    const scorer=last.team===team?last:nearest(team,ball);
    const mates=players.filter(q=>q.team===team && q.role && q!==scorer);
    mates.sort((a,b)=>dist(a,scorer)-dist(b,scorer));
    goalPause=rr(2.8,3.7);
    celebration={at:time,team,group:[scorer,...mates.slice(0,2)],
      style:pick(['slide','wings','leap']),x:sign(ball.x)*rr(14,19),
      y:(sign(scorer.y)||1)*rr(7,11)};
    intended=null;
    ball.x=sign(ball.x)*24.55;
    ball.vx=ball.vy=0;
    shot=false;
    return;
  }
  if(abs(ball.x)>=24) {out();return;}
  if(abs(ball.y)>=14) {
    ball.y=clamp(ball.y,14);
    ball.vy*=-.57;
    intended=null;
    shot=false;
  }
  for(const p of players) {
    if(p===last && flight<.34) continue;
    const reach=p.role?(ball.z>.9?clearance:.87):(p.dive?1.21:1.08);
    if(dist(p,ball)>reach || ball.z>(p.role?1.86:2.35)) continue;
    if(!p.role && shot) {
      stats.saves++;
      N.stats(stats);
      if(chance(.31)) {
        const side=sign(ball.y)||pick([-1,1]);
        kick(p,-26*p.dir,side*rr(7,11),rr(10,14),rr(1,3));
        p.kick=0;
        shot=false;
        N.log('Tipped around the post!');
        break;
      }
      if(chance(.24)) {
        shot=false;
        intended=null;
        kick(p,p.x+p.dir*rr(3,9),pick([-12,12]),rr(7,12),rr(2,4));
        p.kick=0;
        N.log('Pushed away by the keeper!');
        break;
      }
      N.log(p.dive?'A diving save.':'Held by the keeper.');
    } else if(shot && p.team!==last.team && speed>11 && chance(.24)) {
      shot=false;
      kick(p,-26*p.dir,(sign(ball.y)||1)*rr(6,12),rr(10,15),rr(0,3));
      N.log('Deflected by a defender.');
      break;
    } else if(p.team!==last.team) N.log('Intercepted.');
    const firstTime=p===intended && meeting.fromCorner && abs(p.y)<6 && chance(.7);
    possess(p);
    if(firstTime) play(p,true);
    break;
  }
}
function advance(dt) {
  time+=dt;
  const speed=hypot(ball.vx,ball.vy);
  gravity(dt);
  spin+=dt*speed*1.45;
  if(!owner && !restart && speed>10) {
    trail.unshift({x:ball.x,y:ball.y,z:ball.z});
    if(trail.length>6) trail.pop();
  } else trail.length=0;
  train+=dt;
  if(train>crossing) {
    train=-expo(16);
    crossing=rr(9,15);
    trainDir=pick([-1,1]);
  }
  if(goalPause>0) {
    goalPause-=dt;
    if(goalPause<=0) {
      fetching=players[ball.x>0?6:0];
      celebration=null;
    }
  }
  if(N.DEBUG) {
    console.assert(abs(ball.x)<=25 && abs(ball.y)<=14 && (owner || flight<10) && (!restart || time-restart.start<12), 'Ball out of play', ball);
    console.assert(players.every(p=>abs(p.x)<=24 && abs(p.y)<=14), 'Player outside the boards');
  }
  const team=(owner||last).team;
  const press=nearest(1-team,ball);
  const receiver=owner?null:intended&&flight<meeting.duration+.18?intended:nearest(team,ball,flight<.45?last:null);
  for(const p of players) move(p,press,receiver,dt);
  if(goalPause>0) return;
  if(restart) {corner(dt);return;}
  if(fetching) {
    if(dist(fetching,ball)>1.35) return;
    possess(fetching);
    fetching=null;
    goalPause=0;
    if(max(...score)>=7) {
      N.log('First to seven. A fresh game begins.');
      score.fill(0);
    }
    return;
  }
  if(owner) {
    const p=owner;
    dribble(p,press,dt);
    if(p.role || abs(p.y)<4) decision-=dt;
    const blocker=players.find(q=>q.team!==p.team && dist(q,ball)<clearance);
    if(blocker && p.role && ball.z<.9) {
      possess(blocker);
      N.log('Blocked at the feet.');
    } else if(p.role && time-p.received>.38 && dist(press,ball)<1.03 && decision>.2) {
      if(chance(.54)) { press.stop=.36; possess(press); N.log('Won in a tackle.'); }
      else play(p);
    } else if(decision<=0 && ball.z<.45) play(p);
  } else loose(dt);
}

// Keep the ball outside planted legs even between tackles, on receipt,
// and while the kicker is ineligible to take their own pass.
function tick(dt) {
  const prevX=ball.x,prevY=ball.y;
  advance(dt);
  if(ball.z>1.86) return;
  for(const p of players) {
    const x=ball.x-p.x,y=ball.y-p.y;
    const d=hypot(x,y);
    if(d>=clearance) continue;
    const nx=d?x/d:p.dir, ny=d?y/d:0;
    if(goalPause>0 || fetching || restart?.phase==='collect') {
      // The player stops at a dead ball.
      p.x=clamp(ball.x-clearance*nx,23.6);
      p.y=clamp(ball.y-clearance*ny,13.6);
      continue;
    }
    if(!owner && !restart && p===last && flight<.34) {
      // A back pass must clear the standing foot before it can travel.
      const a=prevX-p.x,b=prevY-p.y;
      const side=sign(a*ball.vy-b*ball.vx)||p.dir;
      const angle=Math.atan2(b,a)+side*min(.75,dt*hypot(ball.vx,ball.vy)/clearance);
      ball.x=p.x+clearance*cos(angle);
      ball.y=p.y+clearance*sin(angle);
    } else {
      // Let the ball slide around a boot, removing only inward velocity.
      const inward=min(0,(ball.vx-p.vx)*nx+(ball.vy-p.vy)*ny);
      ball.vx-=inward*nx;
      ball.vy-=inward*ny;
      ball.x=p.x+clearance*nx;
      ball.y=p.y+clearance*ny;
    }
    ball.x=clamp(ball.x,23.99);
    ball.y=clamp(ball.y,13.99);
  }
}

// Painting uses pitch coordinates in metres. On tall windows the camera
// looks down the pitch from behind a goal instead of across the touchline.
const screen=document.getElementById('scene'), base=document.createElement('canvas');
let W,H,vertical,top,bottom,span,unit,c;
const dark='#0b1027', white='#ebffff', mint='#b0f4d2';
function project(x,y,z=0) {
  const u=vertical?y/14:x/24, v=vertical?-x/24:y/14;
  return [W/2+u*span*(1+.095*v),top+(bottom-top)*(v+1)/2-z*unit];
}
function poly(color,...points) {
  c.fillStyle=color;
  c.beginPath();
  for(let i=0;i<points.length;i+=2) c.lineTo(points[i],points[i+1]);
  c.fill();
}
const digits=[0x7b6f,0x2492,0x73e7,0x73cf,0x5bc9,0x79cf,0x79ef,0x7249,0x7bef,0x7bcf];
function number(n,x,y,size,color) {
  c.fillStyle=color;
  for(let i=0;i<15;i++) {
    if(digits[n]&(1<<(14-i))) c.fillRect(x+i%3*size,y+floor(i/3)*size,size,size);
  }
}
function box(x,y,w,h,color) {
  c.fillStyle=color;
  c.fillRect(round(x),round(y),round(w),round(h));
}
function line(a,b,color,width=1) {
  c.lineWidth=width;
  c.strokeStyle=color;
  c.beginPath();
  c.moveTo(...a);
  c.lineTo(...b);
  c.stroke();
}
function ellipse(x,y,w,h,color) {
  c.fillStyle=color;
  c.beginPath();
  c.ellipse(x,y,w,h,0,0,2*PI);
  c.fill();
}
function glow(x,y,r,color) {
  const g=c.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,color);
  g.addColorStop(1,color.slice(0,7)+'00');
  box(x-r,y-r,r*2,r*2,g);
}
function gradient(a,b,...colors) {
  const g=c.createLinearGradient(0,a,0,b);
  colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));
  box(0,a,W,b-a,g);
}
const windows=[], fans=[];
function skyline(rand) {
  gradient(0,top,'#070b29','#282572','#ac4f92','#ffac6f');
  for(let i=0;i<W*.37;i++) box(rand()*W,rand()*top*.7,1,1,rand()<.3?white:'#c3bffe77');
  const mx=W*.68,my=top*.26,mr=min(16,top*.105);
  glow(mx,my,mr*4,'#67c8ff92');
  glow(mx,my,mr*1.9,'#fff4c882');
  ellipse(mx,my,mr,mr,'#fffad9');
  for(let i=0;i<24;i++) {
    const a=rand()*6.28,d=rand()*mr*.76;
    ellipse(mx+d*cos(a),my+d*sin(a),mr*.14,mr*.12,'#e6b7973a');
  }
  for(let i=0;i<25;i++) {
    const x=rand()*W,y=top*(.28+rand()*.36);
    box(x,y,rand()*55+4,1,'#f8acde59');
    box(x-12,y+1,rand()*46+4,2,'#49397988');
  }
  windows.length=0;
  for(let layer=0;layer<3;layer++) {
    for(let x=-3;x<W;) {
      const w=floor(9+rand()*12+layer*6);
      const h=top*(.18+rand()*.38+abs(x/W-.5)*.75-layer*.09);
      const y=max(8,top-h,abs(x+w*.5-mx)<mr+w/2?my+mr+16:0);
      const color=['#47346b','#252253',dark][layer];
      box(x,y,w,top-y,color);
      box(x+3,y-4,w*.54,4,color);
      box(x,y,w*.32,top-y,'#9480ff25');
      box(x,y,w,1,layer===1?'#f8a2ae88':'#afa2ed66');
      box(x+4,y-6,2,2,color);
      if(layer===2) {
        for(let j=y+7;j<top;j+=6) box(x,j,w,1,'#7391df22');
        box(x+w-3,y,3,top-y,'#03091b77');
      }
      if(rand()<.32) {
        box(x+w*.6,y-14,1,12,color);
        windows.push([x+w*.6,y-15,'#ff5269']);
      }
      const light=rand()<.55?'#ffb568':'#70dfff';
      for(let j=4;j<w-2;j+=5) for(let k=y+4;k<top-24;k+=6) {
        if(rand()<.54) continue;
        if(rand()<.09) windows.push([x+j,k,light]);
        else box(x+j,k,3,2,light+(layer===0?'60':'ad'));
      }
      if(layer===1 && rand()<.5) {
        const tint=rand()<.5?'#ff56b5':'#00e9fd';
        box(x,y,w,1,tint);box(x,y,1,h*.33,tint);
        glow(x,y,13,tint+'66');
      }
      x+=w+floor(rand()*5);
    }
  }
  for(let x=0;x<W;x+=38) {
    line([x,top-50],[x,top-24],dark);
    line([x,top-49],[x+19,top-47],'#12162a');
    line([x+19,top-47],[x+38,top-49],'#12162a');
  }
  box(0,top-27,W,5,'#101631');
  box(0,top-27,W,1,'#958098');
  for(let x=0;x<W;x+=43) box(x,top-23,5,23,dark);
  for(let i=0;i<W/4;i++) {
    const x=rand()*W,y=top-rand()*14;
    ellipse(x,y,10,7,rand()<.5?'#0b2030':'#102d39');
  }
}
function turf(rand) {
  gradient(top,H,'#162439','#183644','#061424','#090e1f');
  const edge=y=>span*(.905+.19*(y-top)/(bottom-top));
  const length=bottom-top;
  for(let y=top;y<bottom;y++) {
    const e=edge(y);
    box(W/2-e,y,2*e,1,'#09534b');
    if(vertical) {
      if(floor(12*(y-top)/length)%2) box(W/2-e,y,2*e,1,'#096556');
    } else {
      for(let i=0;i<12;i+=2) box(W/2-e+i*e/6,y,e/6,1,'#096556');
    }
  }
  // Four pools of light, with darker alleys between them.
  c.save();
  c.beginPath();
  c.moveTo(W/2-edge(top),top);c.lineTo(W/2+edge(top),top);
  c.lineTo(W/2+edge(bottom),bottom);c.lineTo(W/2-edge(bottom),bottom);
  c.clip();
  const tint=c.createLinearGradient(0,top,0,bottom);
  tint.addColorStop(0,'#071728b0');tint.addColorStop(.28,'#11584600');
  tint.addColorStop(.78,'#0d544600');tint.addColorStop(1,'#061638bb');
  box(0,top,W,length,tint);
  for(const s of [-1,1]) {
    for(const k of [.22,.78]) {
      c.save();
      c.translate(W/2+s*span*.63,top+length*k);
      c.scale(span*.0077,length*.0051);
      glow(0,0,95,'#52ff9984');
      glow(0,0,47,'#c2ff9229');
      c.restore();
    }
  }
  glow(W/2,top+length*.46,span*.71,'#36ce8755');
  for(let i=0;i<W*H*.16;i++) {
    const y=top+rand()*length;
    c.fillStyle=rand()>.5?'#adff8623':'#00173236';
    c.fillRect(W/2+(rand()*2-1)*edge(y),y,rand()*1.6+.5,.55);
  }
  c.restore();
  function mark(x,y,a,b) {line(project(x,y),project(a,b),'#c9ffe3cb',1.22);}
  function arc(x,r,a,b) {
    for(let t=a;t<b;t+=.075) {
      const end=min(b,t+.075);
      mark(x+r*cos(t),r*sin(t),x+r*cos(end),r*sin(end));
    }
  }
  for(const s of [-1,1]) {
    for(const k of [-1,1]) {
      for(let i=0;i<8;i++) {
        const a=i*PI/16,b=a+PI/16;
        mark(s*(24-cos(a)),k*(14-sin(a)),s*(24-cos(b)),k*(14-sin(b)));
      }
    }
    mark(-24,s*14,24,s*14);
    mark(24*s,-14,24*s,14);
    for(const [d,w] of [[7,8],[2.7,4.6]]) {
      mark(s*(24-d),-w,s*(24-d),w);
      for(const k of [-1,1]) mark(24*s,k*w,s*(24-d),k*w);
    }
    arc(18*s,3.4,s===1?1.88:-1.26,s===1?4.4:1.26);
    ellipse(...project(s*18,0),1.4,1.4,white);
  }
  mark(0,-14,0,14);
  arc(0,4.3,0,PI*2);
  ellipse(...project(0,0),1.6,1.6,white);
  for(const s of [-1,1]) {
    const x=W/2+s*edge(top);
    for(let i=0;i<7;i++){
      const y=top+length*i/7;
      for(let j=0;j<5;j++) {
        const a=W/2+s*(edge(y)+5+j*5);
        line([a,y],[a+s*2,y+length/7],'#73bada13');
      }
      box(W/2+s*(edge(y)+16)-8,y,16,1,'#75a8e11b');
    }
    if(!vertical) {
      for(const z of [-1,1]) {
        const y=top+length*(.5+z*.295);
        const a=W/2+s*(edge(y)+9);
        glow(a,y,35,kits[s===1?1:0]+'48');
        line([a-2*s,y-14],[a+2*s,y+14],kits[s===1?1:0],1.5);
      }
    }
    line([x,top],[W/2+s*edge(bottom),bottom],'#092637',3);
    for(let i=0;i<=10;i++) {
      const y=top+(bottom-top)*i/10;
      box(W/2+s*edge(y)-1,y-10,2,11,'#15223a');
    }
    line([x,top-10],[W/2+s*edge(bottom),bottom-10],'#294557');
  }
}
function sideline() {
  const rail=H-4;
  box(0,bottom+1,W,2,'#263d48');
  for(let i=0;i<W;i+=18) box(i,bottom+1,15,1,'#759899');
  box(0,rail,W,4,'#060a15');
  box(0,rail,W,1,'#4d5374');
  for(let i=0;i<W;i+=42) box(i,rail-2,2,6,dark);
  for(const side of [-1,1]) {
    const x=W/2+side*span*.54, y=bottom+max(12,(H-bottom)*.55);
    for(let k=0;k<3;k++) {
      const a=x+side*(30+k*7);
      box(a-3,y,7,2,dark);
      box(a-2,y-3,5,4,'#ff763b');
      box(a-1,y-6,3,4,'#ffb146');
      box(a-1,y-4,3,1,white);
    }
    box(x-22,y-3,44,6,dark);
    box(x-20,y+3,3,3,'#627a85');
    box(x+17,y+3,3,3,'#627a85');
    box(x-38,y-4,12,7,dark);box(x-37,y-4,10,1,kits[side===1?1:0]);
    line([x-35,y-4],[x-33,y-7],mint);
    line([x-33,y-7],[x-30,y-4],mint);
    box(x-20,y-3,40,2,'#7780a1');
    for(const k of [-1,1]) {
      const a=x+k*10;
      ellipse(a,y-11,3.6,4,dark);
      box(a-2,y-9,4,2,'#b47254');
      box(a-5,y-6,10,6,'#653b41');
      box(a-4,y-8,8,8,kits[side===1?1:0]);
      box(a-4,y-8,8,1,mint);
      number(k===1?2:6,a-1.5,y-6,1,white);
      box(a-4,y,8,2,dark);
    }
    box(x-1,y-6,3,5,'#6beafe');
    box(x,y-7,1,1,white);
    for(const [a,b] of [[W/2+side*span*.905,top],[W/2+side*span*1.095,bottom]]) {
      box(a,b-11,1,11,white);
      box(a+(side===1?0:-5),b-11,6,4,'#ffc84d');
    }
  }
}
function layout() {
  vertical=innerHeight>innerWidth*1.12;
  const scale=vertical?max(348/innerWidth,590/innerHeight):max(560/innerWidth,360/innerHeight);
  W=min(1400,round(innerWidth*scale));
  H=min(1400,round(innerHeight*scale));
  const density=N.LOWQ ? 1.5 : 2;
  screen.width=base.width=round(W*density);
  screen.height=base.height=round(H*density);
  screen.style.width=screen.style.height='100%';
  span=min(W*.416,H*(vertical?.28:.99));
  bottom=round(H*.928);
  top=round(max(H*(vertical?.24:.345),bottom-span*(vertical?3.84:1.03)));
  unit=min(span/(vertical?14:24),(bottom-top)/(vertical?42:23));
  c=base.getContext('2d');
  c.scale(density,density);
  const rand=N.sfc32(...N.cyrb128(N.seed+' skyline'));
  skyline(rand);
  turf(rand);
  sideline();
  fans.length=0;
  for(let i=0;i<27;i++) fans.push([W/2+(rand()<.5?-1:1)*(.2+rand()*.68)*span,rand()*6,rand()>.5?0:1]);
  c=screen.getContext('2d');
  c.scale(density,density);
  draw();
}
function stands() {
  for(const [x,y,color] of windows) {
    if(sin(time*.8+x*y)>.12) box(x,y,2,2,color);
  }
  if(train>0) {
    for(let i=0;i<4;i++) {
      const a=(train/crossing)*(W+239)-i*59;
      const x=trainDir>0?a-59:W-a,y=top-37;
      box(x,y,56,10,'#403962');box(x,y+7,56,2,'#fc5d81');
      box(x+1,y,54,1,'#97a5db');
      box(x+5,y-2,16,2,dark);box(x+34,y-2,16,2,dark);
      for(let k=0;k<2;k++) box(x+10+k*30,y+9,7,2,dark);
      for(let j=2;j<54;j+=7) box(x+j,y+2,5,4,'#ffde9d');
      for(let j=0;j<4;j++) box(x+5+j*14,y+4,2,2,'#6f4761');
      if(!i) glow(x+(trainDir>0?56:0),y+7,12,'#ffe38c');
    }
  }
  for(const [x,a,team] of fans) {
    const y=top-9-sin(time*2+a)*.8-(goalPause>0 && (ball.x>0?0:1)===team?abs(5*sin(time*9+a)):0);
    box(x,y,4,7,dark);box(x,y-3,4,3,'#bf8668');box(x-1,y-5,6,3,dark);
    box(x,y,4,3,kits[team]);
    const hand=celebration?.team===team && time-celebration.at>a*.08?-6:3;
    line([x,y],[x-2,y+hand],'#d89c77');
    line([x+3,y],[x+5,y+hand],'#d89c77');
  }
  for(let x=0;x<W;x+=6) {
    line([x,top],[x-18,top-18],'#a8beea35');
    line([x,top],[x+18,top-18],'#95c3ec35');
    if(x%48===0) box(x,top-20,2,21,dark);
  }
  box(0,top-19,W,1,'#657399');
  box(0,top-5,W,5,dark);
  for(let x=0;x<W;x+=19) box(x,top-4,16,2,x%3?'#388487':'#cf5980');
  for(const s of [-1,1]) {
    const x=W/2+s*span*.84,y=top*.36;
    const end=x-s*span*.38;
    const beam=c.createLinearGradient(x,y,end,top+64);
    beam.addColorStop(0,'#bbecff42');
    beam.addColorStop(1,'#73f1ff00');
    poly(beam,x-17,y,x+17,y,end+96,top+65,end-96,top+65);
    for(let i=y+5;i<top-9;i+=8) {
      line([x-3,i],[x+3,i+8],dark);
      line([x+3,i],[x-3,i+8],dark);
    }
    for(const k of [-1,1]) {
      box(x+3*k,y,1,top-y,dark);
      line([x+k*15,y+4],[x,y+16],dark,1.6);
    }
    box(x-19,y-7,38,14,dark);
    box(x-19,y-7,38,1,'#aeccfa');
    glow(x,y,54+16*noise(time*.027+s*88),'#539aff81');
    glow(x,y,28,'#b3faffbd');
    for(let i=-2;i<=2;i++) for(let j=0;j<2;j++) {
      box(x+7*i-3,y-5+6*j,6,4,white);
      glow(x+7*i,y-3+6*j,7,'#eaffffc0');
    }
    line([x-41,y],[x+41,y],'#d8fbff66',.6);
    box(x-1,y-11,2,2,'#ff6670');
  }
  const x=W/2,y=vertical?top-4*unit-19:top-23;
  box(x-31,y-14,62,28,'#071327');
  box(x-30,y-13,60,26,'#515476');
  box(x-29,y-12,58,24,dark);
  for(let j=-9;j<11;j+=2) box(x-28,y+j,56,1,'#313c5a51');
  box(x-1,y-4,2,2,white);box(x-1,y+2,2,2,white);
  for(const team of [0,1]) {
    const left=x+(team?7:-25),color=kits[team];
    box(left-1,y-11,21,1,color);
    glow(left+9,y,15,color+'45');
    for(let j=0;j<2;j++) number(j?score[team]:0,left+j*11,y-7,2.9,white);
  }
}
function goal(s) {
  const hit=ball.x*s>24 && celebration?time-celebration.at:10;
  const ripple=sin(hit*24)*Math.exp(-hit*4)*.52;
  const post=(y,z,d=0)=>project(s*(24+d),y,z);
  const rear=(y,z)=>post(y,z,1.6-z*.36+ripple*max(0,1-abs(y-ball.y)/4));
  const net='#cffdff72';
  const a=2.65;
  poly('#0518315e',...rear(-a,0),...rear(a,0),...rear(a,2.3),...rear(-a,2.3));
  for(let i=0;i<=14;i++) {
    const y=(i-7)*a/7;
    if(!vertical) line(post(y,0),rear(y,0),'#031830bb',.6);
    line(rear(y,0),rear(y,2.3),net,.55);
    line(rear(y,2.3),post(y,2.3),net,.55);
  }
  for(let i=0;i<=7;i++) {
    const z=2.3*i/7;
    line(rear(-a,z),rear(a,z),net,.55);
    for(const k of [-a,a]) line(post(k,z),rear(k,z),net,.55);
  }
  for(let i=1;i<5;i++) {
    const t=i/5;
    line(post(-a,2.3,t*.77),post(a,2.3,t*.77),net,.55);
    for(const k of [-a,a]) line(post(k,0,t*1.6),post(k,2.3,t*.77),net,.55);
  }
  for(const k of [-a,a]) {
    line(rear(k,0),rear(k,2.3),'#92c8dc',1);
    line(post(k,0),post(k,2.3),white,1.8);
    line(post(k,2.3),rear(k,2.3),mint,1);
  }
  line(post(-a,2.3),post(a,2.3),white,1.9);
}
function player(p) {
  const [x,y]=project(p.x,p.y);
  const run=p.run, keep=!p.role, back=vertical?p.face>0:p.turn<0;
  const step=sin(p.gait), heel=cos(p.gait);
  const carry=p===owner && p.role ? min(1,(time-p.received)/.13) : 0;
  const speed=hypot(p.vx,p.vy);
  const along=carry?(vertical?p.vy:p.vx)/max(1,speed):0;
  const depth=carry?(vertical?-p.vx:p.vy)/max(1,speed):0;
  const untilKick=p===owner?decision:restart?.taker===p && restart.phase==='place'?restart.wait:1;
  const windup=max(0,1-max(0,untilKick)/.16);
  const strike=p.kick?p.kick/.28:-windup*.55, dive=sin(PI*p.dive/.74);
  const brace=keep?1:sin(PI*p.stop/.36);
  const face=vertical?(p.dive?p.reach:p.turn):p.dive?p.dir:p.face;
  const cheer=celebration?.team===p.team;
  const lead=cheer && p===celebration.group[0];
  const elapsed=cheer?time-celebration.at:0;
  const wings=lead && celebration.style==='wings';
  const slide=lead && celebration.style==='slide'?min(1,max(0,(elapsed-1)*3),goalPause*3):0;
  const delay=lead?.5:.3+p.role*.18;
  const jump=cheer && !wings && (!lead || celebration.style==='leap')?
    max(0,1-((elapsed-delay)/.34)**2):0;
  const size=unit/22*(.93+(y-top)/(bottom-top)*.22);
  const stride=run*step*(1-slide);
  const hip=-26+slide*15+brace*4-abs(stride)*2+sin(time*3+p.role)*.6;
  const lean=1-carry*.76*(1-abs(along));
  const u=(3+run*3)*lean-strike*7+brace*2-slide*13,v=hip-16;
  const ink='#090f26', trim=p.team?'#102753':'#fff1cf';
  const kit=p.shirt, shorts=p.team&&!keep?'#edfaff':'#1c2749';
  const sock=keep?kit:p.team?'#142646':'#feeadc';
  c.save();
  c.translate(x,y-size*(jump*9+dive*4));
  c.scale(face*size,size);
  c.translate(0,-14);c.rotate(dive*(vertical?1.4:.95));c.translate(0,14);
  c.lineCap='round';
  function bone(a,b,w,color) {
    line(a,b,ink,w+2);
    line(a,b,color,w);
    line([a[0]-1,a[1]],[b[0]-1,b[1]],'#16163848',w*.42);
  }
  function leg(k) {
    const power=k===1?strike:0, lift=max(0,(2*carry-1)*k*heel)*run;
    const axis=vertical?p.strikeY:p.strikeX;
    const extension=k*(5+stride*11*(1-abs(power))+brace*3)+power*14*(p.kick?abs(axis):1);
    const foot=[extension-5*lift-slide*15,-2-(lift*10+power*6)*(1-slide)];
    if(carry) {
      // Swing the boot clear of the turf on the forward half of the stride.
      const reach=k*stride*11+power*12;
      foot[0]+=carry*((reach*along-k*depth*5)*face-3*lift-foot[0]);
      foot[1]+=carry*((reach*depth+k*along*5)*.74-8*lift-2-foot[1]);
    }
    const knee=[(carry?foot[0]:extension)*.43+k*2+4*lean+brace*3+power*7,(hip+foot[1])*.5-3*lift];
    const thigh=[k*3,hip];
    knee[1]+=slide*(-3-knee[1]);
    bone(knee,foot,4,sock);
    bone(thigh,knee,5,p.skin);
    bone(thigh,[(thigh[0]+knee[0])*.5,(hip+knee[1])*.5],7,shorts);
    line([thigh[0]-2,hip],[thigh[0]-1,hip+4],kit,1.5);
    const toe=[foot[0]+4*lean,foot[1]+1+carry*depth*2];
    line(foot,toe,ink,5);
    line(foot,toe,p.role%2?'#ffad46':'#c8fc64',2.5);
  }
  function arm(k) {
    const swing=-k*stride*8*lean;
    const shoulder=[u+5*k,v+1];
    const elbow=[u+k*(8+brace*3)+swing,v+(cheer?-6:8)-dive*11];
    const hand=[elbow[0]+(keep?k*5:4)+swing*.6+k*strike*8,
      elbow[1]+(cheer?-9:keep?1:6)-run*6-dive*10+sin(time*9+p.role)*jump*3];
    if(wings) {
      elbow[0]=u+15*k; elbow[1]=v;
      hand[0]=u+24*k; hand[1]=v+2*sin(elapsed*6);
    }
    bone(elbow,hand,3.5,p.skin);
    bone(shoulder,elbow,5,kit);
    if(keep) ellipse(...hand,3.6,3.6,white);
  }
  leg(-1);leg(1);arm(1);
  poly(ink,-7,hip+2,u-9,v,u-4,v-4,u+4,v-4,u+9,v,7,hip+2);
  poly(kit,-6,hip,u-8,v,u-4,v-3,u+4,v-3,u+8,v,6,hip);
  poly('#0c103951',-6,hip,u-8,v,u-3,v,-1,hip-4,6,hip);
  line([u-5,v-2],[u+5,v-2],white,1.6);
  if(back) {
    c.save();
    c.translate(u*.65,v+3);
    c.scale(face,1);
    number([1,4,5,7,8,9][p.role],-3,0,1.95,trim);
    c.restore();
  } else {
    line([u-5,v+1],[5,hip-4],trim,2);
    box(u+3,v+2,3,3,white);
  }
  arm(-1);
  const h=v-9;
  ellipse(u+1,h,7,7.8,ink);
  ellipse(u+1,h,6,6.8,p.skin);
  poly('#7d313777',u-5,h-2,u+4,h-2,u+1,h+6,u-4,h+4);
  if(!back) {
    box(u+6,h,2,2,p.skin);
    box(u+4,h-1,1.8,2.5,dark);
  }
  ellipse(u,h-3,6.8,p.cut===3?6.7:5,p.hair);
  box(u-6,h-3,back?11:6,6,p.hair);
  if(p.cut===1) ellipse(u-6,h-7,4,4,p.hair);
  if(p.cut===2) box(u-6,h-3,13,2,kit);
  line([u-4,h-6],[u+2,h-7],'#ffefd67a',1.6);
  c.restore();
}
function draw() {
  c.drawImage(base,0,0,W,H);
  stands();
  for(const p of players) {
    const [x,y]=project(p.x,p.y);
    for(const s of [-1,1]) {
      const dx=(x-W/2-s*span*.84)*unit/span,dy=(y-top)/(bottom-top)*unit;
      poly('#04193647',x-3,y,x+dx-4,y+dy+2,x+dx+3,y+dy+2,x+3,y);
    }
    ellipse(x,y,unit*.87,unit*.25,'#02112897');
  }
  goal(1);
  if(!vertical) goal(-1);
  const [x,y]=project(ball.x,ball.y);
  ellipse(x,y,unit*.46,unit*.21,'#061831ba');
  for(let i=0;i<trail.length;i++) {
    const q=trail[i];
    line([x,y-unit*(.30+ball.z)],project(q.x,q.y,q.z+.30),'#fff7ae13',(7-i)*.72);
  }
  // Depth comes from the ground position, even for an airborne ball.
  const order=[...players,ball].sort((a,b)=>vertical?b.x-a.x:a.y-b.y);
  for(const item of order) {
    if(item===ball) drawBall(x,y);
    else player(item);
  }
  if(vertical) goal(-1);
}
function drawBall(x,y) {
  const h=y-unit*(.30+ball.z);
  glow(x,h,unit*1.15,'#ffd43b8c');
  c.save();
  c.translate(x,h);
  c.rotate(spin);
  const r=unit*.31;
  ellipse(0,0,r+1,r+1,dark);
  ellipse(0,0,r,r,'#ffffef');
  ellipse(0,0,r*.32,r*.32,dark);
  for(let i=0;i<4;i++){
    c.rotate(PI/2);
    ellipse(r*.94,0,r*.2,r*.39,'#224880');
  }
  c.restore();
  if(goalPause>0) {
    const [gx,gy]=project(24*sign(ball.x),ball.y,1);
    glow(gx,gy,22*goalPause,kits[ball.x>0?0:1]+'66');
  }
}
let remainder=0;
function update(dt) {
  remainder+=dt;
  while(remainder>=1/60) {tick(1/60);remainder-=1/60;}
}
if(N.DEBUG) window.TF={
  state:()=>({players,ball,score,stats,owner,time,restart,celebration,intended}),
  step(seconds){update(seconds);draw();},
  draw
};
layout();
addEventListener('resize',layout);
N.stats(stats);
N.run({update,draw});
})();
