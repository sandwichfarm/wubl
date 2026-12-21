// One mark per observed trial of the 64-track dense scan. This view includes
// failed observations. capacity.mjs applies the additional matched-trial rules.
import assert from 'node:assert/strict';
import { scopeOf } from './throttle-targets.mjs';
import { readInputs } from './read-results.mjs';
import { classification, failed, matchingIssues } from './report.mjs';

const targets = { 'headless-shell':'Headless shell', chromium:'Full Chromium', 'electron-native':'Packaged Electron' };
const speeds = [1,2,4], modes = ['lock','adaptive'], arms = ['baseline','feature'];
const counts = [16,32,48,64,80,96,112,128], trials = [1,2,3];
const width = 1152, height = 798;
const plots = [187,669];
const body = [];
const text = (x,y,label,size=15,{color='#ededf0',anchor='start',weight=500}={}) =>
  body.push(`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" text-anchor="${anchor}" font-weight="${weight}">${label}</text>`);
const marker = (id,x,y) => body.push(`<use href="#${id}" x="${x}" y="${y}"/>`);
const rect = (x,y,w,h,fill) => body.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`);

function mark(row) {
  if (row && failed(row)) return 'invalid';
  if (!row || matchingIssues(row).length) return 'unknown';
  const steady = classification(row);
  if (steady==='dirty') return 'miss';
  if (steady!=='clean') return 'unknown';
  return classification(row,'cleanFromStart')==='clean' ? 'start' : 'steady';
}

function heading() {
  rect(0,0,width,height,'#0a0a0c');
  text(24,37,'Dense playback',27,{color:'#f4f4f4',weight:700});
  text(width-24,36,'64 TRACK SLOTS    /    48 kHz    /    512 FRAMES',15,{color:'#bbbcc5',anchor:'end'});
  const legend = [['start',29,'Clean from Play'],['steady',231,'Clean after startup'],['miss',480,'Playback miss'],
    ['invalid',700,'Failed trial'],['unknown',878,'Missing evidence']];
  for (const [id,x,label] of legend) {
    marker(id,x,70);
    text(x+15,75,label,16);
  }
  text(24,114,'Page slowdown',15,{color:'#bbbcc5'});
  for (const [index,x] of plots.entries()) {
    text(x+229,113,index===0 ? 'LOCKED 40 ms' : 'ADAPTIVE',17,{color:'#f4f4f4',anchor:'middle',weight:700});
    counts.forEach((n,j)=>text(x+28+j*57,140,n,16,{color:'#bbbcc5',anchor:'middle',weight:600}));
  }
  text(24,140,'Modules',15,{color:'#bbbcc5'});
}

function plotRow(data,channel,speed,arm,y) {
  for (const [m,mode] of modes.entries()) {
    for (const [k,n] of counts.entries()) {
      for (const t of trials) {
        const item = data.get([channel,speed,mode,arm,n,t].join('/'));
        marker(mark(item),plots[m]+28+k*57+(t-2)*14,y);
      }
    }
  }
}

function panel(data,channel,index) {
  const top = 153 + index*196;
  rect(16,top,width-32,29,{color:'#22222a'});
  text(25,top+20,targets[channel],17,{color:'#ededf0',weight:700});
  for (const [i,speed] of speeds.entries()) {
    const y = top+47+i*54;
    if (i%2===0) rect(16,y-16,width-32,53,{color:'#121216'});
    text(25,y+15,speed+'×',18,{color:'#d8d8dd',weight:700});
    for (const [j,arm] of arms.entries()) {
      const row = y+j*23;
      text(76,row+5,j ? 'Candidate' : 'Main',15,{color:j ? '#ededf0' : '#bbbcc5'});
      plotRow(data,channel,speed,arm,row);
    }
  }
}

function render(files) {
  assert.ok(files.length,'Supply the ten-second dense scan files');
  const data = new Map();
  for (const r of readInputs(files)) {
    assert.ok(Object.hasOwn(targets,r.channel) && r.layout==='dense' && r.trackLimit===64 && r.secs===10);
    assert.equal(scopeOf(r),'page','This chart covers top-page slowdown only');
    assert.ok(speeds.includes(r.throttle) && modes.includes(r.mode) && arms.includes(r.arm) && counts.includes(r.N) && trials.includes(r.trial));
    assert.ok(!r.startupProfile && r.experiment?.PROFILE!=='1' && r.experiment?.WEB_TIMING!=='1');
    const key=[r.channel,r.throttle,r.mode,r.arm,r.N,r.trial].join('/');
    assert.ok(!data.has(key),'Duplicate trial at '+key);
    data.set(key,r);
  }
  heading();
  Object.keys(targets).forEach((channel,i)=>panel(data,channel,i));
  text(24,766,'Three trials per cell, in order. Each trial measures 10 seconds after 2 seconds of startup, then checks the drain.',16);
  text(24,788,'Individual outcomes include overload and setup failures. See the matched results for sustained capacity.',15,{color:'#bbbcc5'});
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title desc">
<title id="title">Dense playback across module counts, slowdown and horizon settings</title>
<desc id="desc">The rows pair main and candidate on each target. Three symbols per count distinguish clean playback from startup misses, steady misses and missing evidence.</desc>
<defs>
<circle id="start" r="5" fill="#1fd18a"/>
<circle id="steady" r="4.25" fill="none" stroke="#80afff" stroke-width="2"/>
<path id="miss" d="M-5 0H5" stroke="#ff8d44" stroke-width="3"/>
<path id="invalid" d="M-4 -4L4 4M-4 4L4 -4" stroke="#ff5c87" stroke-width="2.5"/>
<rect id="unknown" x="-3.5" y="-3.5" width="7" height="7" fill="#84848e"/>
</defs>
<g font-family="Arial, Helvetica, sans-serif">
${body.join('\n')}
</g>
</svg>\n`;
}

process.stdout.write(render(process.argv.slice(2)));
