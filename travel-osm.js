/* Pranju OS — Travel Studio map (25 Dec 2026)
   Free, no key: Esri satellite pictures with place and road names on top, or the OpenStreetMap street map.
   Travel Studio and its Cinema were written for Google Maps; this file gives Leaflet the small part of that interface
   they use, so their code runs unchanged: window.TMap is the object returned here.
   Only map pictures are requested; no route or memory is sent anywhere. */
(function(){'use strict';
var CDN='https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/',loading=null;
function load(){
  if(loading)return loading;
  loading=new Promise(function(res,rej){
    if(!document.getElementById('osmCss')){
      var c=document.createElement('link');c.id='osmCss';c.rel='stylesheet';c.href=CDN+'leaflet.min.css';document.head.appendChild(c);
      var st=document.createElement('style');st.textContent='.leaflet-container{isolation:isolate;font:inherit}.osmPin{background:none;border:0}.osmDark .leaflet-tile-pane{filter:brightness(.72) saturate(.85)}.leaflet-container .leaflet-control-attribution{font-size:9px;line-height:1.3}.satTile{overflow:hidden}.satTile img{position:absolute;max-width:none!important}.osmDark.leaflet-container{background:#1b1f2a}.osmDark .leaflet-control-attribution{background:#11141b99;color:#8a93a6}.osmDark .leaflet-control-attribution a{color:inherit}.leaflet-popup-content{margin:14px}.osmFs{width:34px;height:34px;padding:0!important;border:2px solid #0003!important;border-radius:4px!important;background:#fff!important;color:#222!important;font:18px/1 system-ui!important;cursor:pointer}';
      document.head.appendChild(st)
    }
    if(window.L&&L.map){res();return}
    var s=document.createElement('script');s.src=CDN+'leaflet.min.js';s.onload=function(){res()};
    s.onerror=function(){loading=null;s.remove();rej(new Error('No map could be loaded. Check the internet connection.'))};
    document.head.appendChild(s)
  }).then(function(){return api});
  return loading
}
function ll(p){return [p.lat,p.lng]}

/* Satellite pictures stop at a different zoom from place to place. Where the exact one is missing, enlarge the
   nearest coarser one instead of showing "Map data not yet available". */
function satellite(){
  var Sat=L.GridLayer.extend({createTile:function(c,done){
    var d=L.DomUtil.create('div','satTile'),im=new Image(),up=0;im.alt='';
    im.onload=function(){done(null,d)};
    im.onerror=function(){if(up<5&&c.z-up>1){up++;put()}else done(new Error('no picture'),d)};
    function put(){var k=1<<up,x=c.x>>up,y=c.y>>up;im.style.cssText='width:'+256*k+'px;height:'+256*k+'px;left:'+(-(c.x-x*k)*256)+'px;top:'+(-(c.y-y*k)*256)+'px';
      im.src='https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/'+(c.z-up)+'/'+y+'/'+x+'?blankTile=false'}
    d.appendChild(im);put();return d}});
  function names(n,z){return L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/'+n+'/MapServer/tile/{z}/{y}/{x}',{maxZoom:20,maxNativeZoom:19,zIndex:z})}
  return L.layerGroup([new Sat({maxZoom:20,maxNativeZoom:19,keepBuffer:4,attribution:'© Esri, Maxar, Earthstar Geographics'}),
    names('World_Transportation',4),names('World_Boundaries_and_Places',5)])
}
var PREF='travelMapView';
function OMap(el,o){
  var self=this,dark=!!o.styles,fixed=o.gestureHandling==='none';this.fixed=fixed;
  var m=this.m=L.map(el,{zoomControl:false,attributionControl:true,maxZoom:20,zoomSnap:1,dragging:!fixed,touchZoom:!fixed,scrollWheelZoom:!fixed,doubleClickZoom:!fixed,boxZoom:!fixed,keyboard:!fixed,tapHold:false});
  m.attributionControl.setPrefix(false);
  if(dark)el.classList.add('osmDark');
  var sat=satellite(),view='';try{view=localStorage.getItem(PREF)||''}catch(e){}
  var street=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:20,maxNativeZoom:19,keepBuffer:4,attribution:'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'});
  (view==='street'&&!dark?street:sat).addTo(m);
  m.setView(ll(o.center),o.zoom,{animate:false});
  if(!o.disableDefaultUI){
    if(o.mapTypeControl){L.control.layers({'Satellite':sat,'Street map':street},null,{position:'topleft'}).addTo(m);
      m.on('baselayerchange',function(e){try{localStorage.setItem(PREF,e.layer===street?'street':'satellite')}catch(_){}})}
    L.control.zoom({position:'bottomright'}).addTo(m);
    if(o.fullscreenControl&&el.requestFullscreen){
      var F=L.control({position:'bottomleft'});
      F.onAdd=function(){var b=L.DomUtil.create('button','osmFs');b.type='button';b.textContent='⛶';b.title='Full screen';b.setAttribute('aria-label','Full screen');L.DomEvent.disableClickPropagation(b);
        b.onclick=function(){if(document.fullscreenElement)document.exitFullscreen();else el.requestFullscreen().catch(function(){})};return b};
      F.addTo(m)
    }
  }
  if(window.ResizeObserver){this.ro=new ResizeObserver(function(){if(!el.isConnected){self.ro.disconnect();return}m.invalidateSize({animate:false})});this.ro.observe(el)}
}
OMap.prototype={
  addListener:function(ev,fn){
    if(ev==='click')this.m.on('click',function(e){var p=e.latlng.wrap();fn({latLng:{lat:function(){return p.lat},lng:function(){return p.lng}}})});
    else this.m.on(ev==='zoom_changed'?'zoomend':ev,function(){fn()})
  },
  getZoom:function(){return this.m.getZoom()},
  setZoom:function(z){this.m.setZoom(z,{animate:!this.fixed})},
  setCenter:function(p){this.moveCamera({center:p})},
  panTo:function(p){this.moveCamera({center:p})},
  /* same zoom: slide the map (setView would reload every tile, which flickers when called each frame) */
  moveCamera:function(o){
    var m=this.m,z=o.zoom==null?m.getZoom():Math.min(20,o.zoom);
    if(z!==m.getZoom()){m.setView(o.center?ll(o.center):m.getCenter(),z,{animate:false});return}
    if(!o.center)return;
    m.stop();
    var d=m.project(ll(o.center),z).subtract(m.project(m.getCenter(),z)).round();
    if(d.x||d.y)m.panBy(d,{animate:false})
  },
  fitBounds:function(b,pad){
    pad=pad||{top:28,left:28,right:28,bottom:28};if(b.isEmpty())return;
    this.m.fitBounds(b.b,{paddingTopLeft:[pad.left||0,pad.top||0],paddingBottomRight:[pad.right||0,pad.bottom||0],maxZoom:17,animate:false})
  }
};

function Bounds(){this.b=null}
Bounds.prototype={extend:function(p){if(this.b)this.b.extend(ll(p));else this.b=L.latLngBounds(ll(p),ll(p));return this},isEmpty:function(){return !this.b}};

/* a path that redraws its line when changed, at most once a frame */
function Path(line,a){this.line=line;this.a=(a||[]).slice()}
Path.prototype={getLength:function(){return this.a.length},getAt:function(i){return this.a[i]},setAt:function(i,p){this.a[i]=p;this.line.dirty()},push:function(p){this.a.push(p);this.line.dirty();return this.a.length}};

function Line(o){this.o=Object.assign({},o);this.p=new Path(this,o.path);this.l=null;this.edge=null;this.map=null;this.raf=0;if(o.map)this.setMap(o.map)}
Line.prototype={
  style:function(){var o=this.o;return {color:o.strokeColor,opacity:o.strokeOpacity,weight:this.map&&!this.map.fixed?o.strokeWeight+1:o.strokeWeight,dashArray:o.icons?'2 7':null,interactive:false,lineCap:'round',lineJoin:'round'}},
  dirty:function(){var s=this;if(s.raf||!s.l)return;s.raf=requestAnimationFrame(function(){s.raf=0;if(s.l)s.l.setLatLngs(s.p.a.map(ll))})},
  setMap:function(map){
    if(this.edge){this.edge.remove();this.edge=null}if(this.l){this.l.remove();this.l=null}this.map=map;if(!map)return;
    if(!map.fixed&&!this.o.icons){if(!map.m.getPane('osmedge'))map.m.createPane('osmedge').style.zIndex=399;
      this.edge=L.polyline(this.p.a.map(ll),{pane:'osmedge',color:'#fff',opacity:.9,weight:this.o.strokeWeight+4,interactive:false}).addTo(map.m)}
    var st=this.style(),z=this.o.zIndex;
    if(z!=null){st.pane='osmz'+z;if(!map.m.getPane(st.pane)){var pn=map.m.createPane(st.pane);pn.style.zIndex=400+z;pn.style.pointerEvents='none'}}
    this.l=L.polyline(this.p.a.map(ll),st).addTo(map.m)
  },
  getPath:function(){return this.p},
  setPath:function(a){this.p=new Path(this,a);if(this.l)this.l.setLatLngs(this.p.a.map(ll))},
  setOptions:function(o){Object.assign(this.o,o);if(this.l)this.l.setStyle(this.style())}
};

function esc(s){return String(s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function Pin(o){this.o=Object.assign({},o);this.k=null;this.fns=[];if(o.map)this.setMap(o.map)}
Pin.prototype={
  icon:function(){
    var i=this.o.icon,t=this.o.label;
    if(!i)return L.divIcon({className:'osmPin',iconSize:[27,40],iconAnchor:[13.5,40],html:'<svg width="27" height="40" viewBox="0 0 27 40"><path d="M13.5 1C6.6 1 1 6.5 1 13.4 1 22.6 13.5 39 13.5 39S26 22.6 26 13.4C26 6.5 20.4 1 13.5 1z" fill="#ea4335" stroke="#b31412"/><circle cx="13.5" cy="13.5" r="4.5" fill="#7a0f0c"/></svg>'});
    var w=i.strokeWeight||0,r=i.scale+w/2,d=Math.ceil(r*2);
    return L.divIcon({className:'osmPin',iconSize:[d,d],iconAnchor:[d/2,d/2],html:'<svg width="'+d+'" height="'+d+'" style="display:block"><circle cx="'+d/2+'" cy="'+d/2+'" r="'+i.scale+'" fill="'+esc(i.fillColor)+'" fill-opacity="'+(i.fillOpacity==null?1:i.fillOpacity)+'" stroke="'+esc(i.strokeColor)+'" stroke-opacity="'+(i.strokeOpacity==null?1:i.strokeOpacity)+'" stroke-width="'+w+'"/>'+(t?'<text x="50%" y="50%" dy=".35em" text-anchor="middle" font-size="13" font-weight="700" fill="'+esc(t.color||'#fff')+'">'+esc(t.text)+'</text>':'')+'</svg>'})
  },
  setMap:function(map){
    if(this.k){this.k.remove();this.k=null}this.map=map;if(!map||!this.o.position)return;
    var s=this;this.k=L.marker(ll(this.o.position),{icon:this.icon(),title:this.o.title||'',alt:this.o.title||'Map pin',interactive:this.o.clickable!==false,keyboard:this.o.clickable!==false,zIndexOffset:(this.o.zIndex||0)*10,bubblingMouseEvents:false});
    this.k.on('click',function(){s.fns.forEach(function(f){f()})});this.k.addTo(map.m)
  },
  setPosition:function(p){this.o.position=p;if(this.k)this.k.setLatLng(ll(p));else if(this.map)this.setMap(this.map)},
  getPosition:function(){return this.o.position},
  getIcon:function(){return this.o.icon},
  setIcon:function(i){this.o.icon=i;if(this.k)this.k.setIcon(this.icon())},
  addListener:function(ev,f){if(ev==='click')this.fns.push(f)}
};

function Info(o){this.o=o||{};this.fns=[];this.ready=[];this.quiet=false;this.pop=null;this.node=null}
Info.prototype={
  setContent:function(n){this.node=n},
  addListener:function(ev,f){if(ev==='closeclick')this.fns.push(f)},
  open:function(x){
    var s=this;s.close();
    var pop=s.pop=L.popup({maxWidth:s.o.maxWidth||300,minWidth:230,autoClose:false,closeOnClick:false,closeOnEscapeKey:false,offset:[0,-32],autoPanPaddingTopLeft:[12,58],autoPanPaddingBottomRight:[12,12]}).setLatLng(ll(x.anchor.getPosition())).setContent(s.node);
    pop.on('remove',function(){if(s.pop!==pop)return;s.pop=null;s.fns.forEach(function(f){f()})});
    x.map.m.addLayer(pop);
    /* Save / Cancel move the editor out of the pop-up mid-tap; without this the same tap would count as a tap on the map */
    var pe=pop.getElement();if(pe&&!pe.osmStop){pe.osmStop=true;pe.addEventListener('click',function(e){e.stopPropagation()})}
    setTimeout(function(){var r=s.ready;s.ready=[];if(s.pop===pop)r.forEach(function(f){f()})},0)
  },
  close:function(){var p=this.pop;this.pop=null;if(p)p.remove()}
};
function Geo(){}Geo.prototype.geocode=function(){return Promise.resolve({results:[]})};

var api={osm:true,Map:OMap,LatLngBounds:Bounds,Polyline:Line,Marker:Pin,InfoWindow:Info,Geocoder:Geo,SymbolPath:{CIRCLE:0},event:{addListenerOnce:function(o,ev,f){if(o instanceof Info&&ev==='domready')o.ready.push(f)}}};
window.TravelOSM={load:load};
})();
