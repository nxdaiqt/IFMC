(function(){
"use strict";

/* =====================================================================
   Lưu ý: đây là một trang tĩnh (host trên Netlify, không có backend/DB).
   Toàn bộ dữ liệu được lưu trong localStorage của TRÌNH DUYỆT đang mở,
   nghĩa là dữ liệu là RIÊNG cho từng máy/trình duyệt, không đồng bộ
   giữa nhiều người dùng hoặc nhiều thiết bị. Dùng nút "Xuất JSON" /
   "Nhập JSON" để sao lưu hoặc chuyển dữ liệu sang máy khác.
   Nếu cần nhiều người cùng truy cập chung một dữ liệu, cần bổ sung
   backend (ví dụ Netlify Functions + một cơ sở dữ liệu như Supabase,
   Firebase, hoặc FaunaDB).
   ===================================================================== */

const LS_PLOTS = 'fsc_plots_v1';
const LS_BOUNDARIES_META = 'fsc_boundaries_meta_v1';
const LS_BOUNDARY_DATA_PREFIX = 'fsc_boundary_data_v1:';

/* ===================== STATE ===================== */
let plots = [];
let boundaries = []; // {id,name,color,visible}
let boundaryLayers = {}; // id -> L.geoJSON layer instance
let editingId = null;
let pickMode = false;
let previewLine = null;
const palette = ['#E3A857','#B39DDB','#8FB996','#D98C6B','#9FC1D9','#D4B483'];
let paletteIdx = 0;
const colorForId = {};

function colorFor(id){
  if(!colorForId[id]) colorForId[id] = palette[(paletteIdx++) % palette.length];
  return colorForId[id];
}

/* ===================== STORAGE (localStorage) ===================== */
function lsGet(key){
  try{ return localStorage.getItem(key); }catch(e){ return null; }
}
function lsSet(key, val){
  try{ localStorage.setItem(key, val); return true; }catch(e){ return false; }
}
function lsRemove(key){
  try{ localStorage.removeItem(key); }catch(e){}
}

function loadAll(){
  try{
    const raw = lsGet(LS_PLOTS);
    plots = raw ? JSON.parse(raw) : [];
  }catch(e){ plots = []; }
  try{
    const raw = lsGet(LS_BOUNDARIES_META);
    boundaries = raw ? JSON.parse(raw) : [];
  }catch(e){ boundaries = []; }

  boundaries.forEach(b=>{
    try{
      const raw = lsGet(LS_BOUNDARY_DATA_PREFIX+b.id);
      if(raw) addBoundaryToMap(b, JSON.parse(raw));
    }catch(e){ /* skip corrupted entry */ }
  });

  renderPlots();
  renderList();
  renderLayerItems();
  updateStats();
}
function savePlots(){
  if(!lsSet(LS_PLOTS, JSON.stringify(plots))){
    showToast('Không thể lưu dữ liệu vào bộ nhớ trình duyệt (có thể bộ nhớ đã đầy).');
  }
}
function saveBoundariesMeta(){
  lsSet(LS_BOUNDARIES_META, JSON.stringify(boundaries));
}

/* ===================== MAP INIT ===================== */
const map = L.map('map', {zoomControl:true}).setView([16.0, 107.9], 6);

const satellite = L.tileLayer('https://{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
  subdomains:['mt0','mt1','mt2','mt3'], maxZoom:21, attribution:'Google Satellite'
});
const hybrid = L.tileLayer('https://{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
  subdomains:['mt0','mt1','mt2','mt3'], maxZoom:21, attribution:'Google Hybrid'
});
const streets = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom:19, attribution:'© OpenStreetMap'
});
hybrid.addTo(map);
L.control.layers({
  'Vệ tinh (Satellite)': satellite,
  'Vệ tinh + nhãn (Hybrid)': hybrid,
  'Bản đồ đường phố': streets
}, {}, {position:'topright'}).addTo(map);

const plotLayerGroup = L.layerGroup().addTo(map);

map.on('click', function(e){
  if(!pickMode) return;
  addCoordRow(e.latlng.lng.toFixed(6), e.latlng.lat.toFixed(6));
  updatePreviewLine();
});

/* ===================== HELPERS ===================== */
function uid(){ return 'p_' + Date.now().toString(36) + Math.random().toString(36).slice(2,7); }
function escapeHtml(s){
  return String(s==null?'':s).replace(/[&<>"']/g, c=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}
function formatArea(a){ const n = Number(a); return (isNaN(n)?'-':n.toFixed(2)) + ' ha'; }
function showToast(msg){
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(showToast._h);
  showToast._h = setTimeout(()=>t.classList.remove('show'), 2600);
}
function polygonCentroid(latlngs){
  let lat=0,lng=0;
  latlngs.forEach(p=>{lat+=p[0]; lng+=p[1];});
  return [lat/latlngs.length, lng/latlngs.length];
}

/* ===================== COORD ROWS ===================== */
function addCoordRow(x, y){
  const wrap = document.getElementById('coordRows');
  const row = document.createElement('div');
  row.className = 'coord-row';
  row.innerHTML = `
    <input type="number" step="any" class="coord-x" placeholder="X (kinh độ)" value="${x!=null?x:''}">
    <input type="number" step="any" class="coord-y" placeholder="Y (vĩ độ)" value="${y!=null?y:''}">
    <button type="button" class="rm">&times;</button>`;
  row.querySelector('.rm').addEventListener('click', ()=>{ row.remove(); updatePreviewLine(); });
  row.querySelectorAll('input').forEach(inp=>inp.addEventListener('input', updatePreviewLine));
  wrap.appendChild(row);
}
function getCoordRows(){
  return Array.from(document.querySelectorAll('#coordRows .coord-row')).map(row=>{
    const x = parseFloat(row.querySelector('.coord-x').value);
    const y = parseFloat(row.querySelector('.coord-y').value);
    return [x,y];
  }).filter(p=>!isNaN(p[0]) && !isNaN(p[1]));
}
function clearCoordRows(){ document.getElementById('coordRows').innerHTML=''; }
function updatePreviewLine(){
  if(previewLine){ map.removeLayer(previewLine); previewLine=null; }
  const pts = getCoordRows();
  if(pts.length < 2) return;
  const latlngs = pts.map(p=>[p[1],p[0]]);
  previewLine = L.polyline(latlngs, {color:'#B3492D', weight:2, dashArray:'4,4'}).addTo(map);
}

document.getElementById('btnAddRow').addEventListener('click', ()=>addCoordRow());
document.getElementById('btnPickMap').addEventListener('click', function(){
  pickMode = !pickMode;
  this.classList.toggle('active-pick', pickMode);
  this.textContent = pickMode ? '📍 Đang chọn... (bấm để dừng)' : '📍 Chọn điểm trên bản đồ';
  map.getContainer().style.cursor = pickMode ? 'crosshair' : '';
});

/* ===================== TABS ===================== */
document.querySelectorAll('.tab-btn').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    document.querySelectorAll('.tab-btn').forEach(b=>b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p=>p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-'+btn.dataset.tab).classList.add('active');
  });
});
function goToFormTab(){
  document.querySelector('.tab-btn[data-tab="form"]').click();
}

/* ===================== FORM SUBMIT ===================== */
document.getElementById('plotForm').addEventListener('submit', function(e){
  e.preventDefault();
  const errBox = document.getElementById('formError');
  errBox.style.display='none';

  const maLo = document.getElementById('f_maLo').value.trim();
  const hoTen = document.getElementById('f_hoTen').value.trim();
  const dienTich = parseFloat(document.getElementById('f_dienTich').value);
  const namTrong = parseInt(document.getElementById('f_namTrong').value);
  const loaiCay = document.getElementById('f_loaiCay').value.trim();
  const points = getCoordRows();

  if(!maLo || !hoTen || isNaN(dienTich) || isNaN(namTrong) || !loaiCay || points.length<1){
    errBox.textContent = 'Vui lòng điền đầy đủ Mã lô, Họ tên, Diện tích, Năm trồng, Loài cây và ít nhất 1 điểm tọa độ.';
    errBox.style.display='block';
    return;
  }

  const data = {
    id: editingId || uid(),
    maLo, hoTen,
    diaChi: document.getElementById('f_diaChi').value.trim(),
    maCNQSD: document.getElementById('f_maCNQSD').value.trim(),
    dienThoai: document.getElementById('f_dienThoai').value.trim(),
    gioiTinh: document.getElementById('f_gioiTinh').value,
    danToc: document.getElementById('f_danToc').value.trim(),
    dienTich, loaiCay, namTrong,
    matDo: document.getElementById('f_matDo').value ? parseFloat(document.getElementById('f_matDo').value) : null,
    points
  };

  if(editingId){
    const idx = plots.findIndex(p=>p.id===editingId);
    if(idx>-1) plots[idx] = data;
  } else {
    plots.push(data);
  }
  savePlots();
  renderPlots();
  renderList();
  updateStats();
  const centroid = points.length>=2 ? polygonCentroid(points.map(p=>[p[1],p[0]])) : [points[0][1], points[0][0]];
  map.flyTo(centroid, Math.max(map.getZoom(),16));
  showToast(editingId ? 'Đã cập nhật lô rừng.' : 'Đã thêm lô rừng mới.');
  resetForm();
});

document.getElementById('btnCancelEdit').addEventListener('click', resetForm);

function resetForm(){
  editingId = null;
  document.getElementById('plotForm').reset();
  clearCoordRows();
  addCoordRow();
  if(previewLine){ map.removeLayer(previewLine); previewLine=null; }
  pickMode=false;
  const pb = document.getElementById('btnPickMap');
  pb.classList.remove('active-pick'); pb.textContent='📍 Chọn điểm trên bản đồ';
  map.getContainer().style.cursor='';
  document.getElementById('btnSubmit').textContent='Lưu lô rừng';
  document.getElementById('btnCancelEdit').style.display='none';
  document.getElementById('formError').style.display='none';
}

/* ===================== EDIT / DELETE ===================== */
window.appEditPlot = function(id){
  const p = plots.find(x=>x.id===id);
  if(!p) return;
  editingId = id;
  document.getElementById('f_maLo').value = p.maLo;
  document.getElementById('f_hoTen').value = p.hoTen;
  document.getElementById('f_diaChi').value = p.diaChi||'';
  document.getElementById('f_maCNQSD').value = p.maCNQSD||'';
  document.getElementById('f_dienThoai').value = p.dienThoai||'';
  document.getElementById('f_gioiTinh').value = p.gioiTinh||'';
  document.getElementById('f_danToc').value = p.danToc||'';
  document.getElementById('f_dienTich').value = p.dienTich;
  document.getElementById('f_loaiCay').value = p.loaiCay;
  document.getElementById('f_namTrong').value = p.namTrong;
  document.getElementById('f_matDo').value = p.matDo||'';
  clearCoordRows();
  p.points.forEach(pt=>addCoordRow(pt[0], pt[1]));
  updatePreviewLine();
  document.getElementById('btnSubmit').textContent='Cập nhật lô rừng';
  document.getElementById('btnCancelEdit').style.display='inline-block';
  goToFormTab();
  map.closePopup();
};
window.appDeletePlot = function(id){
  if(!confirm('Xóa lô rừng này khỏi hệ thống?')) return;
  plots = plots.filter(p=>p.id!==id);
  savePlots();
  renderPlots(); renderList(); updateStats();
  map.closePopup();
  showToast('Đã xóa lô rừng.');
};

/* ===================== RENDER MAP PLOTS ===================== */
function popupHtml(p){
  return `<div class="popup-card">
    <h4>${escapeHtml(p.maLo)}</h4>
    <table>
      <tr><td>Chủ rừng</td><td>${escapeHtml(p.hoTen)}</td></tr>
      <tr><td>Địa chỉ</td><td>${escapeHtml(p.diaChi||'-')}</td></tr>
      <tr><td>Số CNQSDĐ</td><td>${escapeHtml(p.maCNQSD||'-')}</td></tr>
      <tr><td>Điện thoại</td><td>${escapeHtml(p.dienThoai||'-')}</td></tr>
      <tr><td>Giới tính</td><td>${escapeHtml(p.gioiTinh||'-')}</td></tr>
      <tr><td>Dân tộc</td><td>${escapeHtml(p.danToc||'-')}</td></tr>
      <tr><td>Diện tích</td><td>${formatArea(p.dienTich)}</td></tr>
      <tr><td>Loài cây</td><td>${escapeHtml(p.loaiCay)}</td></tr>
      <tr><td>Năm trồng</td><td>${escapeHtml(String(p.namTrong))}</td></tr>
      <tr><td>Mật độ</td><td>${p.matDo?escapeHtml(String(p.matDo))+' cây/ha':'-'}</td></tr>
    </table>
    <div class="popup-actions">
      <button class="e" onclick="appEditPlot('${p.id}')">Sửa</button>
      <button class="d" onclick="appDeletePlot('${p.id}')">Xóa</button>
    </div>
  </div>`;
}

function renderPlots(){
  plotLayerGroup.clearLayers();
  plots.forEach(p=>{
    const latlngs = p.points.map(pt=>[pt[1], pt[0]]);
    const color = colorFor(p.id);
    let layer, labelLatLng;
    if(latlngs.length>=3){
      layer = L.polygon(latlngs, {color:'#B3492D', weight:2, dashArray:'6,4', fillColor:color, fillOpacity:0.45});
      labelLatLng = polygonCentroid(latlngs);
    } else if(latlngs.length===2){
      layer = L.polyline(latlngs, {color:'#B3492D', weight:3, dashArray:'6,4'});
      labelLatLng = latlngs[0];
    } else {
      layer = L.circleMarker(latlngs[0], {radius:8, color:'#B3492D', weight:2, fillColor:color, fillOpacity:0.9});
      labelLatLng = latlngs[0];
    }
    layer.bindPopup(popupHtml(p));
    plotLayerGroup.addLayer(layer);

    const labelHtml = `<div class="plot-label">
        <div class="plot-title">${escapeHtml(p.maLo)} - ${escapeHtml(p.hoTen)}</div>
        <div class="plot-divider"></div>
        <div class="plot-sub">${escapeHtml(p.loaiCay)} - ${escapeHtml(String(p.namTrong))} - ${formatArea(p.dienTich)}</div>
      </div>`;
    const icon = L.divIcon({className:'plot-label-icon', html:labelHtml, iconSize:null});
    const labelMarker = L.marker(labelLatLng, {icon, interactive:true});
    labelMarker.bindPopup(popupHtml(p));
    plotLayerGroup.addLayer(labelMarker);
  });
}

/* ===================== LIST TAB ===================== */
function renderList(filter){
  const wrap = document.getElementById('plotList');
  const f = (filter||'').toLowerCase();
  const items = plots.filter(p => !f || p.maLo.toLowerCase().includes(f) || p.hoTen.toLowerCase().includes(f));
  if(items.length===0){
    wrap.innerHTML = `<div class="empty-state"><div class="glyph">🌲</div>Chưa có lô rừng nào phù hợp.<br>Hãy thêm lô rừng mới ở tab bên cạnh.</div>`;
    return;
  }
  wrap.innerHTML = items.map(p=>`
    <div class="plot-card" data-id="${p.id}">
      <div class="row1"><span class="malo">${escapeHtml(p.maLo)}</span><span class="area">${formatArea(p.dienTich)}</span></div>
      <div class="hoten">${escapeHtml(p.hoTen)}</div>
      <div class="meta">${escapeHtml(p.loaiCay)} · Trồng ${escapeHtml(String(p.namTrong))} · ${p.points.length} điểm</div>
      <div class="card-actions">
        <button class="e" onclick="event.stopPropagation();appEditPlot('${p.id}')">Sửa</button>
        <button class="d" onclick="event.stopPropagation();appDeletePlot('${p.id}')">Xóa</button>
      </div>
    </div>`).join('');
  wrap.querySelectorAll('.plot-card').forEach(card=>{
    card.addEventListener('click', ()=>{
      const p = plots.find(x=>x.id===card.dataset.id);
      if(!p) return;
      const latlngs = p.points.map(pt=>[pt[1],pt[0]]);
      const center = latlngs.length>1 ? polygonCentroid(latlngs) : latlngs[0];
      map.flyTo(center, 17);
    });
  });
}
document.getElementById('searchBox').addEventListener('input', function(){ renderList(this.value); });

/* ===================== STATS ===================== */
function updateStats(){
  document.getElementById('statCount').textContent = plots.length;
  const total = plots.reduce((s,p)=>s+(Number(p.dienTich)||0),0);
  document.getElementById('statArea').textContent = total.toFixed(2);
}

/* ===================== EXPORT / IMPORT ===================== */
document.getElementById('btnExport').addEventListener('click', ()=>{
  const blob = new Blob([JSON.stringify(plots,null,2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'lo-rung-fsc-'+new Date().toISOString().slice(0,10)+'.json';
  a.click();
  URL.revokeObjectURL(url);
});
document.getElementById('importFile').addEventListener('change', function(e){
  const file = e.target.files[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onload = function(){
    try{
      const data = JSON.parse(reader.result);
      if(!Array.isArray(data)) throw new Error('invalid');
      let added=0;
      data.forEach(d=>{
        if(d && d.maLo && d.points){ d.id = d.id || uid(); plots.push(d); added++; }
      });
      savePlots();
      renderPlots(); renderList(); updateStats();
      showToast('Đã nhập '+added+' lô rừng.');
    }catch(err){
      showToast('Tệp JSON không hợp lệ.');
    }
  };
  reader.readAsText(file);
  e.target.value='';
});

/* ===================== BOUNDARY LAYERS (KML/KMZ/GeoJSON) ===================== */
const fabLayers = document.getElementById('fabLayers');
const layerPanel = document.getElementById('layerPanel');
fabLayers.addEventListener('click', ()=> layerPanel.classList.toggle('open'));

function getText(el, tag){ const n = el.getElementsByTagName(tag)[0]; return n ? n.textContent : ''; }
function parseCoordsText(t){
  return t.trim().split(/\s+/).filter(Boolean).map(pair=>{
    const parts = pair.split(',').map(Number);
    return [parts[0], parts[1]];
  });
}
function kmlToGeoJSON(kmlText){
  const dom = new DOMParser().parseFromString(kmlText, 'text/xml');
  const placemarks = dom.getElementsByTagName('Placemark');
  const features = [];
  for(const pm of placemarks){
    const name = getText(pm,'name');
    const point = pm.getElementsByTagName('Point')[0];
    const line = pm.getElementsByTagName('LineString')[0];
    const poly = pm.getElementsByTagName('Polygon')[0];
    const multi = pm.getElementsByTagName('MultiGeometry')[0];
    let geometry = null;
    if(point){
      const c = parseCoordsText(getText(point,'coordinates'));
      if(c[0]) geometry = {type:'Point', coordinates:c[0]};
    } else if(line){
      geometry = {type:'LineString', coordinates:parseCoordsText(getText(line,'coordinates'))};
    } else if(poly){
      const outerEl = poly.getElementsByTagName('outerBoundaryIs')[0];
      const outerCoordEl = outerEl ? outerEl.getElementsByTagName('coordinates')[0] : null;
      const rings = [parseCoordsText(outerCoordEl?outerCoordEl.textContent:'')];
      const inners = poly.getElementsByTagName('innerBoundaryIs');
      for(const inner of inners){
        const ce = inner.getElementsByTagName('coordinates')[0];
        if(ce) rings.push(parseCoordsText(ce.textContent));
      }
      geometry = {type:'Polygon', coordinates:rings};
    } else if(multi){
      const polys = multi.getElementsByTagName('Polygon');
      if(polys.length){
        const coordsArr = [];
        for(const p of polys){
          const oe = p.getElementsByTagName('outerBoundaryIs')[0];
          const ce = oe ? oe.getElementsByTagName('coordinates')[0] : null;
          coordsArr.push([parseCoordsText(ce?ce.textContent:'')]);
        }
        geometry = {type:'MultiPolygon', coordinates:coordsArr};
      }
    }
    if(geometry) features.push({type:'Feature', properties:{name}, geometry});
  }
  return {type:'FeatureCollection', features};
}
async function kmzToGeoJSON(arrayBuffer){
  const zip = await JSZip.loadAsync(arrayBuffer);
  let kmlEntry = null;
  zip.forEach((relPath, file)=>{ if(!kmlEntry && relPath.toLowerCase().endsWith('.kml')) kmlEntry = file; });
  if(!kmlEntry) throw new Error('Không tìm thấy .kml trong .kmz');
  const text = await kmlEntry.async('text');
  return kmlToGeoJSON(text);
}

function addBoundaryToMap(meta, geojson){
  const layer = L.geoJSON(geojson, {
    style: {color: meta.color, weight:2, fillColor:meta.color, fillOpacity:0.15, dashArray:'3,3'},
    pointToLayer: (f, latlng)=> L.circleMarker(latlng, {radius:6, color:meta.color, weight:2, fillOpacity:0.8}),
    onEachFeature: (f, lyr)=>{
      if(f.properties && f.properties.name) lyr.bindPopup(escapeHtml(f.properties.name));
    }
  });
  boundaryLayers[meta.id] = layer;
  if(meta.visible!==false) layer.addTo(map);
}

async function handleBoundaryFile(file){
  const lower = file.name.toLowerCase();
  const id = uid();
  const meta = {id, name:file.name, color: palette[(paletteIdx++)%palette.length], visible:true};
  try{
    let geojson;
    if(lower.endsWith('.geojson') || lower.endsWith('.json')){
      geojson = JSON.parse(await file.text());
    } else if(lower.endsWith('.kml')){
      geojson = kmlToGeoJSON(await file.text());
    } else if(lower.endsWith('.kmz')){
      geojson = await kmzToGeoJSON(await file.arrayBuffer());
    } else if(lower.endsWith('.gpkg')){
      showToast('Định dạng .gpkg chưa được hỗ trợ trực tiếp. Vui lòng chuyển sang GeoJSON/KML.');
      return;
    } else {
      showToast('Định dạng tệp chưa được hỗ trợ.');
      return;
    }
    if(!geojson.features || !geojson.features.length){
      showToast('Không tìm thấy đối tượng địa lý nào trong tệp.');
      return;
    }
    addBoundaryToMap(meta, geojson);
    boundaries.push(meta);
    saveBoundariesMeta();
    lsSet(LS_BOUNDARY_DATA_PREFIX+id, JSON.stringify(geojson));
    renderLayerItems();
    showToast('Đã thêm lớp: '+file.name);
    try{ map.fitBounds(boundaryLayers[id].getBounds(), {maxZoom:16}); }catch(e){}
  }catch(err){
    showToast('Không đọc được tệp: '+file.name);
  }
}
document.getElementById('boundaryFile').addEventListener('change', function(e){
  Array.from(e.target.files).forEach(handleBoundaryFile);
  e.target.value='';
});

function renderLayerItems(){
  const wrap = document.getElementById('layerItems');
  if(boundaries.length===0){ wrap.innerHTML=''; return; }
  wrap.innerHTML = boundaries.map(b=>`
    <div class="layer-item">
      <span class="dot" style="background:${b.color}"></span>
      <span class="name" title="${escapeHtml(b.name)}">${escapeHtml(b.name)}</span>
      <input type="checkbox" ${b.visible!==false?'checked':''} data-id="${b.id}" class="lyr-toggle">
      <button data-id="${b.id}" class="lyr-remove">&times;</button>
    </div>`).join('');
  wrap.querySelectorAll('.lyr-toggle').forEach(cb=>{
    cb.addEventListener('change', function(){
      const b = boundaries.find(x=>x.id===this.dataset.id);
      b.visible = this.checked;
      const layer = boundaryLayers[b.id];
      if(layer){ this.checked ? layer.addTo(map) : map.removeLayer(layer); }
      saveBoundariesMeta();
    });
  });
  wrap.querySelectorAll('.lyr-remove').forEach(btn=>{
    btn.addEventListener('click', function(){
      const id = this.dataset.id;
      const layer = boundaryLayers[id];
      if(layer) map.removeLayer(layer);
      delete boundaryLayers[id];
      boundaries = boundaries.filter(b=>b.id!==id);
      saveBoundariesMeta();
      lsRemove(LS_BOUNDARY_DATA_PREFIX+id);
      renderLayerItems();
    });
  });
}

/* ===================== INIT ===================== */
addCoordRow();
loadAll();
})();
