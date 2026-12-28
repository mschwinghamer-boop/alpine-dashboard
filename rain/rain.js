'use strict';
(() => {
const $=id=>document.getElementById(id);
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const num=(v)=>finite(v)?v.toFixed(1):'—';
const labelDate=(date,short=false)=>new Intl.DateTimeFormat('en-CA',{weekday:short?'short':'long',month:'short',day:'numeric',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));
const localDate=(offset=0)=>{const d=new Date();d.setDate(d.getDate()+offset);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
const dates=Array.from({length:14},(_,i)=>localDate(i));
const colors=['#a9e4f0','#52b6de','#2583c5','#214fa9','#56228c','#b52773'];
const paint=v=>!finite(v)?'#b5b7bc':v<.1?'transparent':colors[v<2?0:v<5?1:v<10?2:v<25?3:v<50?4:5];
const showStatus=t=>$('status').textContent=t;
const cache=new Map(), TTL=20*60*1000, maxPoints=144;
let map,grid,pointMarker,mode='radar',day=dates[0],gridPoints=[],step=2,gridSeq=0,gridTimer,gridController,pointSeq=0,pointController,pointData=null,pointCoord=null,gridError='';
let radarFrames=[],radarHost='',radarIndex=0,radarLayer,coverageLayer,radarTime=0,radarBusy=false,radarTimer=0,playing=false,radarError='',coverageError=false;
const key=p=>p.lat.toFixed(4)+','+p.lon.toFixed(4);
function getCache(p){const item=cache.get(key(p));return item&&Date.now()-item.fetched<TTL?item:null;}
function putCache(p,data){cache.set(key(p),{fetched:Date.now(),daily:data});while(cache.size>1800)cache.delete(cache.keys().next().value);}
function unpack(row){const d=row?.daily;if(!Array.isArray(d?.time))return null;const out={};for(let i=0;i<d.time.length;i++){const r=d.rain_sum?.[i],s=d.showers_sum?.[i];out[d.time[i]]=finite(r)&&finite(s)?Math.max(0,r+s):null;}return out;}
async function request(points,signal){
 const url=new URL('https://api.open-meteo.com/v1/forecast');
 url.search=new URLSearchParams({latitude:points.map(p=>p.lat.toFixed(4)).join(','),longitude:points.map(p=>p.lon.toFixed(4)).join(','),daily:'rain_sum,showers_sum',timezone:'auto',past_days:'1',forecast_days:'15',precipitation_unit:'mm',cell_selection:'nearest'});
 const res=await fetch(url,{signal});if(!res.ok)throw Error('Forecast service returned HTTP '+res.status);
 const raw=await res.json(), rows=Array.isArray(raw)?raw:[raw];
 if(rows.length!==points.length)throw Error('Incomplete forecast response');
 return rows.map((row,i)=>{const data=unpack(row);if(data)putCache(points[i],data);return data;});
}
function mapPoints(){
 const b=map.getBounds(), south=Math.max(-84,b.getSouth()),north=Math.min(84,b.getNorth()),west=Math.max(-180,b.getWest()),east=Math.min(180,b.getEast());
 let spacing=Math.max(.125,4/Math.pow(2,Math.max(0,Math.floor(map.getZoom())-3)));
 let samples=[];
 for(let tries=0;tries<12;tries++){
  samples=[];
  for(let lat=Math.floor(south/spacing)*spacing+spacing/2;lat<north+spacing/2;lat+=spacing)
   for(let lon=Math.floor(west/spacing)*spacing+spacing/2;lon<east+spacing/2;lon+=spacing)
    if(lat>=-84&&lat<=84&&lon>=-180&&lon<=180)samples.push({lat,lon});
  if(samples.length<=maxPoints)break;
  spacing*=1.5;
 }
 return {points:samples,step:spacing};
}
function drawGrid(){
 if(mode!=='forecast'||!grid)return;
 grid.clearLayers();
 let ready=0,wet=0;
 for(const p of gridPoints){
  const v=getCache(p)?.daily?.[day];
  if(finite(v)){ready++;if(v>=.1)wet++;}
  const half=step/2;
  if(finite(v)&&v<.1)continue;
  L.rectangle([[Math.max(-85,p.lat-half),Math.max(-180,p.lon-half)],[Math.min(85,p.lat+half),Math.min(180,p.lon+half)]],{pane:'forecast',stroke:false,fill:true,fillColor:paint(v),fillOpacity:finite(v)?.66:.24,interactive:false}).addTo(grid);
 }
 return {ready,wet};
}
function gridStatus(prefix=''){
 const counts=drawGrid();if(!counts)return;
 const km=Math.round(step*111);
 showStatus([prefix,counts.ready+'/'+gridPoints.length+' model samples · approx. '+km+' km north–south spacing',gridError].filter(Boolean).join(' · '));
}
async function loadGrid(){
 if(mode!=='forecast'||!map)return;
 gridController?.abort();const controller=gridController=new AbortController(), seq=++gridSeq;
 ({points:gridPoints,step}=mapPoints());gridError='';
 const missing=gridPoints.filter(p=>!getCache(p));
 gridStatus(missing.length?'Loading daily forecasts…':'Daily forecast');
 for(let i=0;i<missing.length;i+=24){
  if(seq!==gridSeq||mode!=='forecast'||controller.signal.aborted)return;
  try{await request(missing.slice(i,i+24),controller.signal);}
  catch(e){if(controller.signal.aborted)return;gridError='Some model data could not load. Refresh to retry.';break;}
  if(seq===gridSeq)gridStatus('Loading daily forecasts…');
 }
 if(seq===gridSeq&&!controller.signal.aborted)gridStatus('Daily forecast');
}
function scheduleGrid(){if(mode!=='forecast')return;clearTimeout(gridTimer);gridController?.abort();gridTimer=setTimeout(loadGrid,650);}
function renderDate(){
 $('day').value=day;const i=dates.indexOf(day);$('prev').disabled=i<=0;$('next').disabled=i>=dates.length-1;
 $('day-note').textContent=labelDate(day)+' · 24-hour total';
 if(mode==='forecast')gridStatus('Daily forecast');
 renderPoint();
}
function selectDay(d){if(!dates.includes(d))return;day=d;renderDate();}
for(const [i,d] of dates.entries())$('day').add(new Option((i===0?'Today · ':i===1?'Tomorrow · ':'')+labelDate(d,true),d));
$('day').onchange=()=>selectDay($('day').value);
$('prev').onclick=()=>selectDay(dates[dates.indexOf(day)-1]);
$('next').onclick=()=>selectDay(dates[dates.indexOf(day)+1]);
function renderPoint(){
 if(!pointData)return;
 $('days').hidden=false;$('days').replaceChildren();
 for(const date of dates){
  const value=pointData[date];const btn=document.createElement('button');btn.type='button';btn.className='day';btn.setAttribute('aria-pressed',String(date===day));btn.title=labelDate(date);
  const small=document.createElement('small');small.textContent=date===dates[0]?'Today':labelDate(date,true);
  const b=document.createElement('b');b.textContent=num(value);const unit=document.createElement('small');unit.textContent=finite(value)?'mm':'No data';
  const bar=document.createElement('div');bar.className='bar';const fill=document.createElement('i');fill.style.width=finite(value)?Math.min(100,value/50*100)+'%':'0';fill.style.backgroundColor=paint(value);bar.append(fill);btn.append(small,b,unit,bar);
  btn.onclick=()=>{selectDay(date);if(mode!=='forecast')switchMode('forecast');};$('days').append(btn);
 }
}
async function choosePoint(lat,lng){
 const p={lat:Math.max(-84,Math.min(84,lat)),lon:((lng+180)%360+360)%360-180};pointCoord=p;pointData=null;pointController?.abort();const controller=pointController=new AbortController(),seq=++pointSeq;
 if(pointMarker)pointMarker.setLatLng([p.lat,p.lon]);else pointMarker=L.circleMarker([p.lat,p.lon],{radius:7,color:'#fff',weight:3,fillColor:'#234f63',fillOpacity:1,pane:'markerPane',interactive:false}).addTo(map);
 $('point-title').textContent='Rain outlook · '+p.lat.toFixed(2)+'°, '+p.lon.toFixed(2)+'°';
 $('point-note').textContent='Loading 14 days of modeled rain…';$('clear-point').hidden=false;$('days').hidden=true;
 try{const data=getCache(p)?.daily||(await request([p],controller.signal))[0];if(seq!==pointSeq)return;if(!data)throw Error('Missing model values');
  pointData=data;$('point-note').textContent='Rain + showers, local calendar day. Select a date to display it on the forecast map.';renderPoint();
 }catch(e){if(controller.signal.aborted||seq!==pointSeq)return;$('point-note').textContent='Point forecast unavailable. Tap again or refresh to retry.';}
}
$('clear-point').onclick=()=>{++pointSeq;pointController?.abort();pointCoord=null;pointData=null;if(pointMarker){map.removeLayer(pointMarker);pointMarker=null;}$('point-title').textContent='14-day rain outlook';$('point-note').textContent='Tap any location on either map to see the daily rain totals there.';$('clear-point').hidden=true;$('days').hidden=true;};
const radarTileOptions={tileSize:512,zoomOffset:-1,maxNativeZoom:8,maxZoom:14,minZoom:3,noWrap:true,updateWhenIdle:true,keepBuffer:1};
function stop(){playing=false;clearTimeout(radarTimer);$('play').textContent='▶ Play';}
function radarStatus(){const when=radarFrames[radarIndex]?.time;if(mode!=='radar')return;const age=when?Math.max(0,Math.round((Date.now()/1000-when)/60)):null;
 showStatus(radarError||(!radarFrames.length?'Observed radar unavailable. Try Refresh.':('Observed radar · '+radarFrames.length+' recent frames'+(age!==null?' · selected image '+age+' min old':'')+(coverageError?' · coverage mask unavailable':''))));}
function showFrame(i){
 if(mode!=='radar'||!radarFrames.length)return;
 radarIndex=Math.max(0,Math.min(radarFrames.length-1,i));const frame=radarFrames[radarIndex];$('timeline').value=String(radarIndex);$('radar-time').textContent=new Date(frame.time*1000).toLocaleString('en-CA',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short'});
 if(radarLayer)map.removeLayer(radarLayer);
 const layer=L.tileLayer(radarHost+frame.path+'/512/{z}/{x}/{y}/2/1_1.png',{...radarTileOptions,pane:'radar',opacity:.85,attribution:'<a href="https://www.rainviewer.com/">RainViewer</a>'});
 radarLayer=layer;radarError='';
 layer.on('tileerror',()=>{if(layer===radarLayer&&mode==='radar'){radarError='Some radar tiles failed or are rate-limited. Pause and refresh later.';stop();radarStatus();}});layer.addTo(map);radarStatus();
}
function mountCoverage(){
 if(coverageLayer)map.removeLayer(coverageLayer);coverageError=false;
 coverageLayer=L.tileLayer(radarHost+'/v2/coverage/0/512/{z}/{x}/{y}/0/0_0.png',{...radarTileOptions,pane:'coverage',opacity:.22,attribution:'<a href="https://www.rainviewer.com/">RainViewer</a>'});
 coverageLayer.on('tileerror',()=>{coverageError=true;radarStatus();}).addTo(map);
}
async function loadRadar(force=false){
 if(mode!=='radar'||radarBusy)return;
 if(!force&&radarFrames.length&&Date.now()-radarTime<300000){if(!coverageLayer||!map.hasLayer(coverageLayer))mountCoverage();showFrame(radarFrames.length-1);return;}
 radarBusy=true;stop();showStatus('Loading recent observed radar frames…');
 try{const r=await fetch('https://api.rainviewer.com/public/weather-maps.json');if(!r.ok)throw Error('Radar HTTP '+r.status);const data=await r.json();const host=new URL(data.host);if(host.protocol!=='https:'||!/(^|\.)rainviewer\.com$/.test(host.hostname))throw Error('Invalid tile source');
  const frames=(data.radar?.past||[]).filter(f=>finite(f.time)&&typeof f.path==='string'&&/^\/v2\/radar\/[a-zA-Z0-9_/-]+$/.test(f.path)).sort((a,b)=>a.time-b.time);
  if(!frames.length)throw Error('No radar frames available');radarFrames=frames;radarHost=host.origin;radarTime=Date.now();radarError='';$('timeline').max=String(frames.length-1);$('timeline').disabled=$('latest').disabled=$('play').disabled=false;
  if(mode==='radar'){mountCoverage();showFrame(frames.length-1);}
 }catch(e){if(mode==='radar'){radarError='Radar unavailable right now. Daily forecasts are still accessible. Refresh to retry.';radarStatus();}}finally{radarBusy=false;$('refresh').disabled=false;}
}
function tick(){if(!playing||mode!=='radar')return;showFrame((radarIndex+1)%radarFrames.length);if(playing){const s=map.getSize(),tiles=(Math.ceil(s.x/512)+1)*(Math.ceil(s.y/512)+1);radarTimer=setTimeout(tick,Math.max(3000,tiles*850));}}
$('play').onclick=()=>{if(playing){stop();return;}if(!radarFrames.length)return;playing=true;$('play').textContent='⏸ Pause';tick();};
$('timeline').oninput=()=>{stop();showFrame(Number($('timeline').value));};
$('latest').onclick=()=>{stop();showFrame(radarFrames.length-1);};
function switchMode(next){
 if(!map||mode===next)return;
 stop();mode=next;
 $('radar-tab').setAttribute('aria-pressed',String(mode==='radar'));$('forecast-tab').setAttribute('aria-pressed',String(mode==='forecast'));
 $('radar-tools').hidden=$('radar-legend').hidden=mode!=='radar';$('forecast-tools').hidden=$('forecast-legend').hidden=mode!=='forecast';
 if(mode==='radar'){
  gridSeq++;gridController?.abort();clearTimeout(gridTimer);grid.clearLayers();loadRadar();
 }else{
  if(radarLayer){map.removeLayer(radarLayer);radarLayer=null;}if(coverageLayer){map.removeLayer(coverageLayer);coverageLayer=null;}
  renderDate();loadGrid();
 }
}
$('radar-tab').onclick=()=>switchMode('radar');$('forecast-tab').onclick=()=>switchMode('forecast');
const regions={north:[[24,-135],[60,-60]],west:[[32,-130],[49,-109]],desert:[[31,-119],[39,-106]],east:[[36,-91],[53,-65]],alaska:[[51,-171],[70,-120]]};
function region(){map.fitBounds(regions[$('region').value]||regions.north,{padding:[8,8]});}
$('region').onchange=()=>{stop();region();};
$('locate').onclick=()=>{
 if(!navigator.geolocation){showStatus('Location is unavailable. Pan or zoom the map instead.');return;}
 $('locate').disabled=true;navigator.geolocation.getCurrentPosition(p=>{$('locate').disabled=false;map.setView([p.coords.latitude,p.coords.longitude],8);choosePoint(p.coords.latitude,p.coords.longitude);},()=>{$('locate').disabled=false;showStatus('Location was not available. You can still pan and tap the map.');},{enableHighAccuracy:false,timeout:10000,maximumAge:120000});
};
$('refresh').onclick=()=>{if(mode==='radar'){if(!radarBusy){$('refresh').disabled=true;loadRadar(true);}}else{for(const p of gridPoints)cache.delete(key(p));loadGrid();}if(pointCoord){cache.delete(key(pointCoord));choosePoint(pointCoord.lat,pointCoord.lon);}};
$('fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await $('map-panel').requestFullscreen();}catch(e){showStatus('Full screen is unavailable in this browser. The map remains zoomable.');}};
document.addEventListener('fullscreenchange',()=>setTimeout(()=>map?.invalidateSize(),100));
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();else if(mode==='radar'&&Date.now()-radarTime>300000)loadRadar();});
if(!window.L){showStatus('Map library unavailable. Reload when connected to the internet.');return;}
map=L.map('map',{minZoom:3,maxZoom:14,maxBounds:[[-75,-180],[80,180]],maxBoundsViscosity:1,zoomSnap:.5,scrollWheelZoom:true});
map.createPane('coverage');map.getPane('coverage').style.zIndex=300;map.createPane('forecast');map.getPane('forecast').style.zIndex=310;map.createPane('radar');map.getPane('radar').style.zIndex=320;
for(const pane of ['coverage','forecast','radar'])map.getPane(pane).style.pointerEvents='none';
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',maxZoom:19,noWrap:true}).addTo(map);
grid=L.layerGroup().addTo(map);region();renderDate();
map.on('moveend',scheduleGrid);map.on('movestart',()=>{if(playing)stop();if(mode==='forecast'){clearTimeout(gridTimer);gridController?.abort();}});map.on('click',e=>choosePoint(e.latlng.lat,e.latlng.lng));
if(location.hash==='#forecast')switchMode('forecast');else loadRadar();
setInterval(()=>{if(!document.hidden&&mode==='radar'&&!playing&&Date.now()-radarTime>300000)loadRadar();},60000);
})();
