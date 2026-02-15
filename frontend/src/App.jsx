import { useState, useEffect, useRef, useCallback } from 'react';

// ─── FARE CALCULATION ENGINE ─────────────────────────────────────────────────
// Shared logic (same formulas used in Telegram bot)

const TAXI_SERVICES = [
  { id: 'yandex',    name: 'Яндекс Go',  color: '#ffcc00', textColor: '#000', icon: '🟡', baseFare: 99,  perKm: 15, perMin: 9, surgeMultiplier: 1.0, minFare: 199 },
  { id: 'citymobil', name: 'Ситимобил',  color: '#36b37e', textColor: '#fff', icon: '🟢', baseFare: 89,  perKm: 12, perMin: 7, surgeMultiplier: 1.0, minFare: 169 },
  { id: 'gett',      name: 'Gett',       color: '#ff6600', textColor: '#fff', icon: '🟠', baseFare: 109, perKm: 14, perMin: 8, surgeMultiplier: 1.0, minFare: 219 },
  { id: 'maxim',     name: 'Максим',     color: '#2196f3', textColor: '#fff', icon: '🔵', baseFare: 59,  perKm: 10, perMin: 6, surgeMultiplier: 1.0, minFare: 129 },
];

const TARIFFS = [
  { id: 'economy', name: 'Эконом', multiplier: 1.0, icon: '🚗' },
  { id: 'comfort', name: 'Комфорт', multiplier: 1.4, icon: '🚙' },
  { id: 'business', name: 'Бизнес', multiplier: 2.2, icon: '🚘' },
  { id: 'premium', name: 'Премиум', multiplier: 3.0, icon: '🏎' },
];

// Quick straight-line distance for UI previews (order cards)
function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// OSRM routing — real road distance, duration, and route geometry
async function getRoute(fromLat, fromLng, toLat, toLng) {
  const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`;
  const res = await fetch(url);
  const data = await res.json();
  if (data.code !== 'Ok' || !data.routes || data.routes.length === 0) return null;
  const route = data.routes[0];
  return {
    distanceKm: Math.round(route.distance / 100) / 10,
    durationMin: Math.round(route.duration / 60),
    geometry: route.geometry, // GeoJSON LineString
  };
}

function getSurge() {
  const hour = new Date().getHours();
  if ((hour >= 7 && hour <= 9) || (hour >= 17 && hour <= 20)) return 1.3;
  if (hour >= 22 || hour <= 5) return 1.5;
  return 1.0;
}

function calculateFares(distanceKm, durationMin, tariff) {
  const surge = getSurge();
  return TAXI_SERVICES.map(service => {
    const raw = (service.baseFare + service.perKm * distanceKm + service.perMin * durationMin) * tariff.multiplier * surge;
    const fare = Math.max(service.minFare * tariff.multiplier, Math.round(raw / 10) * 10);
    return { ...service, fare, surge, tariffName: tariff.name };
  }).sort((a, b) => a.fare - b.fare);
}

// ─── GEOCODING (Nominatim) ───────────────────────────────────────────────────

async function geocodeAddress(query) {
  const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=5&countrycodes=ru&accept-language=ru`);
  const data = await res.json();
  return data.map(r => ({ lat: parseFloat(r.lat), lng: parseFloat(r.lon), display: r.display_name }));
}

// ─── PRESET ORDERS (for demo) ────────────────────────────────────────────────

const DEMO_ORDERS = [
  { id: 1, from: { lat: 55.7558, lng: 37.6176, name: 'Красная площадь' }, to: { lat: 55.7522, lng: 37.6156, name: 'ГУМ' }, status: 'new' },
  { id: 2, from: { lat: 55.7539, lng: 37.6208, name: 'Метро Площадь Революции' }, to: { lat: 55.7965, lng: 37.5373, name: 'Аэропорт Шереметьево' }, status: 'new' },
  { id: 3, from: { lat: 55.7331, lng: 37.5876, name: 'ул. Большая Якиманка, 22' }, to: { lat: 55.7075, lng: 37.7234, name: 'МКАД, южное направление' }, status: 'new' },
  { id: 4, from: { lat: 55.7616, lng: 37.6389, name: 'Чистые пруды' }, to: { lat: 55.7312, lng: 37.6053, name: 'Парк Горького' }, status: 'new' },
  { id: 5, from: { lat: 55.7100, lng: 37.6295, name: 'Метро Тульская' }, to: { lat: 55.7740, lng: 37.6836, name: 'Измайловский парк' }, status: 'new' },
];

// ─── ICONS ───────────────────────────────────────────────────────────────────

function IconMapPin({ className = '' }) {
  return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>;
}
function IconNavigation() {
  return <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>;
}
function IconClock() {
  return <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>;
}
function IconRoute() {
  return <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg>;
}
function IconTelegram() {
  return <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg>;
}
function IconRefresh() {
  return <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>;
}
function IconSearch() {
  return <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>;
}
function IconCheck() {
  return <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>;
}
function IconBell() {
  return <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>;
}
function IconX() {
  return <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>;
}
function IconArrowDown() {
  return <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg>;
}
function IconZap() {
  return <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>;
}

// ─── MAP COMPONENT ───────────────────────────────────────────────────────────

function MapView({ pointA, pointB, routeGeometry }) {
  const mapRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const layersRef = useRef([]);

  useEffect(() => {
    if (!mapRef.current || mapInstanceRef.current) return;
    const L = window.L;
    if (!L) return;
    const map = L.map(mapRef.current, { zoomControl: false }).setView([55.7558, 37.6176], 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png').addTo(map);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    mapInstanceRef.current = map;
    return () => { map.remove(); mapInstanceRef.current = null; };
  }, []);

  useEffect(() => {
    const L = window.L;
    const map = mapInstanceRef.current;
    if (!L || !map) return;

    layersRef.current.forEach(m => map.removeLayer(m));
    layersRef.current = [];

    const createIcon = (color, label) => L.divIcon({
      className: '',
      html: `<div style="background:${color};width:32px;height:32px;border-radius:50%;border:3px solid white;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;color:white;box-shadow:0 2px 8px rgba(0,0,0,0.4)">${label}</div>`,
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    });

    if (pointA) {
      const m = L.marker([pointA.lat, pointA.lng], { icon: createIcon('#e94560', 'A') }).addTo(map);
      m.bindPopup(`<b>Точка А</b><br/>${pointA.name || ''}`);
      layersRef.current.push(m);
    }
    if (pointB) {
      const m = L.marker([pointB.lat, pointB.lng], { icon: createIcon('#00c853', 'B') }).addTo(map);
      m.bindPopup(`<b>Точка Б</b><br/>${pointB.name || ''}`);
      layersRef.current.push(m);
    }

    if (pointA && pointB && routeGeometry) {
      // Draw real road route from OSRM GeoJSON
      const coords = routeGeometry.coordinates.map(([lng, lat]) => [lat, lng]);
      const line = L.polyline(coords, {
        color: '#e94560', weight: 4, opacity: 0.9
      }).addTo(map);
      layersRef.current.push(line);
      map.fitBounds(line.getBounds(), { padding: [50, 50] });
    } else if (pointA && pointB) {
      // Fallback: dashed straight line while route loads
      const line = L.polyline([[pointA.lat, pointA.lng], [pointB.lat, pointB.lng]], {
        color: '#e94560', weight: 3, dashArray: '8, 8', opacity: 0.6
      }).addTo(map);
      layersRef.current.push(line);
      map.fitBounds(line.getBounds(), { padding: [50, 50] });
    } else if (pointA) {
      map.setView([pointA.lat, pointA.lng], 14);
    }
  }, [pointA, pointB, routeGeometry]);

  return <div ref={mapRef} className="w-full h-full min-h-[300px]" />;
}

// ─── ADDRESS INPUT ───────────────────────────────────────────────────────────

function AddressInput({ label, value, onChange, icon, color }) {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [loading, setLoading] = useState(false);
  const timeoutRef = useRef(null);

  const handleInput = (val) => {
    setQuery(val);
    if (val.length < 3) { setSuggestions([]); return; }
    clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(async () => {
      setLoading(true);
      const results = await geocodeAddress(val);
      setSuggestions(results);
      setShowDropdown(true);
      setLoading(false);
    }, 400);
  };

  const selectSuggestion = (s) => {
    onChange({ lat: s.lat, lng: s.lng, name: s.display.split(',').slice(0, 2).join(',') });
    setQuery(s.display.split(',').slice(0, 2).join(','));
    setShowDropdown(false);
  };

  useEffect(() => {
    if (value?.name && !query) setQuery(value.name);
  }, [value]);

  return (
    <div className="relative">
      <label className="text-xs font-medium text-text-secondary mb-1 block">{label}</label>
      <div className="relative">
        <div className={`absolute left-3 top-1/2 -translate-y-1/2 w-3 h-3 rounded-full`} style={{ background: color }} />
        <input type="text" value={query} onChange={e => handleInput(e.target.value)} onFocus={() => suggestions.length > 0 && setShowDropdown(true)} onBlur={() => setTimeout(() => setShowDropdown(false), 200)}
          className="w-full bg-surface-light border border-border rounded-xl pl-8 pr-10 py-3 text-sm text-text-primary placeholder-text-secondary/50 focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent transition-all"
          placeholder="Введите адрес..." />
        {loading && <div className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 border-2 border-accent border-t-transparent rounded-full animate-spin" />}
        {!loading && value && <div className="absolute right-3 top-1/2 -translate-y-1/2 text-success"><IconCheck /></div>}
      </div>
      {showDropdown && suggestions.length > 0 && (
        <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-surface-light border border-border rounded-xl shadow-2xl overflow-hidden max-h-48 overflow-y-auto">
          {suggestions.map((s, i) => (
            <button key={i} onMouseDown={() => selectSuggestion(s)}
              className="w-full text-left px-4 py-3 text-sm hover:bg-surface border-b border-border/50 last:border-0 transition-colors">
              <span className="text-text-primary">{s.display.split(',').slice(0, 2).join(',')}</span>
              <span className="text-text-secondary text-xs block mt-0.5">{s.display.split(',').slice(2, 4).join(',')}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── FARE CARD ───────────────────────────────────────────────────────────────

function FareCard({ service, index, best }) {
  return (
    <div className={`animate-fade-up relative flex items-center gap-4 p-4 rounded-xl border transition-all hover:scale-[1.02] ${best ? 'border-success bg-success/5 shadow-lg shadow-success/10' : 'border-border bg-surface-light hover:border-accent/30'}`}
      style={{ animationDelay: `${index * 100}ms` }}>
      {best && (
        <div className="absolute -top-2 -right-2 bg-success text-white text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
          <IconZap /> Лучшая цена
        </div>
      )}
      <div className="w-12 h-12 rounded-xl flex items-center justify-center text-2xl" style={{ background: service.color + '20' }}>
        {service.icon}
      </div>
      <div className="flex-1">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-text-primary">{service.name}</span>
          <span className="text-xs px-1.5 py-0.5 rounded bg-surface text-text-secondary">{service.tariffName}</span>
        </div>
        {service.surge > 1 && (
          <span className="text-xs text-warning flex items-center gap-1 mt-0.5">
            <IconZap /> Повышенный спрос x{service.surge}
          </span>
        )}
      </div>
      <div className="text-right">
        <div className="text-xl font-bold text-text-primary animate-count-up">{service.fare.toLocaleString()} ₽</div>
      </div>
    </div>
  );
}

// ─── ORDER CARD ──────────────────────────────────────────────────────────────

function OrderCard({ order, onSelect, active }) {
  const dist = haversineDistance(order.from.lat, order.from.lng, order.to.lat, order.to.lng).toFixed(1);
  return (
    <button onClick={() => onSelect(order)}
      className={`w-full text-left p-4 rounded-xl border transition-all hover:scale-[1.01] animate-slide-in ${active ? 'border-accent bg-accent/10' : 'border-border bg-surface-light hover:border-accent/30'}`}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-bold text-accent">Заказ #{order.id}</span>
        <span className="flex items-center gap-1 text-xs text-text-secondary"><IconRoute /> ~{dist} км</span>
      </div>
      <div className="space-y-1.5">
        <div className="flex items-start gap-2">
          <div className="w-2.5 h-2.5 rounded-full bg-accent mt-1.5 flex-shrink-0" />
          <span className="text-sm text-text-primary leading-tight">{order.from.name}</span>
        </div>
        <div className="flex items-start gap-2">
          <div className="w-2.5 h-2.5 rounded-full bg-success mt-1.5 flex-shrink-0" />
          <span className="text-sm text-text-primary leading-tight">{order.to.name}</span>
        </div>
      </div>
    </button>
  );
}

// ─── TELEGRAM PREVIEW ────────────────────────────────────────────────────────

function TelegramPreview({ fares, distance, duration, pointA, pointB }) {
  if (!fares || fares.length === 0) return null;
  return (
    <div className="animate-fade-up">
      <div className="flex items-center gap-2 mb-3">
        <div className="text-[#29b6f6]"><IconTelegram /></div>
        <h3 className="text-sm font-semibold text-text-primary">Telegram Bot Preview</h3>
      </div>
      <div className="bg-[#17212b] rounded-xl p-4 border border-[#2b3945] font-mono text-sm">
        <div className="text-[#8bb4d9] mb-2">🚕 <span className="font-bold text-white">Расчёт стоимости поездки</span></div>
        <div className="text-[#6b8da4] mb-1">📍 Откуда: <span className="text-[#e8e8e8]">{pointA?.name}</span></div>
        <div className="text-[#6b8da4] mb-1">🏁 Куда: <span className="text-[#e8e8e8]">{pointB?.name}</span></div>
        <div className="text-[#6b8da4] mb-1">📏 Расстояние: <span className="text-[#e8e8e8]">{distance} км</span></div>
        <div className="text-[#6b8da4] mb-3">⏱ Время: <span className="text-[#e8e8e8]">~{duration} мин</span></div>
        <div className="border-t border-[#2b3945] pt-2 mb-2 text-[#8bb4d9] font-bold">💰 Цены:</div>
        {fares.map((f, i) => (
          <div key={f.id} className="flex justify-between py-0.5">
            <span className="text-[#e8e8e8]">{i === 0 ? '✅' : '  '} {f.name}</span>
            <span className={i === 0 ? 'text-[#4caf50] font-bold' : 'text-[#e8e8e8]'}>{f.fare} ₽</span>
          </div>
        ))}
        {fares[0]?.surge > 1 && (
          <div className="mt-2 text-[#ffc107] text-xs">⚡ Повышенный спрос: x{fares[0].surge}</div>
        )}
        <div className="mt-3 text-[#6b8da4] text-xs">Обновлено: {new Date().toLocaleTimeString('ru-RU')}</div>
      </div>
    </div>
  );
}

// ─── MAIN APP ────────────────────────────────────────────────────────────────

export default function App() {
  const [pointA, setPointA] = useState(null);
  const [pointB, setPointB] = useState(null);
  const [fares, setFares] = useState([]);
  const [distance, setDistance] = useState(null);
  const [duration, setDuration] = useState(null);
  const [routeGeometry, setRouteGeometry] = useState(null);
  const [selectedTariff, setSelectedTariff] = useState(TARIFFS[0]);
  const [loading, setLoading] = useState(false);
  const [activeOrder, setActiveOrder] = useState(null);
  const [orders, setOrders] = useState(DEMO_ORDERS);
  const [showNotification, setShowNotification] = useState(false);
  const [tab, setTab] = useState('manual'); // 'manual' | 'orders'
  const [mobilePanel, setMobilePanel] = useState('input'); // 'input' | 'results'

  // Calculate fares using OSRM routing
  const calculate = useCallback(async () => {
    if (!pointA || !pointB) return;
    setLoading(true);
    try {
      const route = await getRoute(pointA.lat, pointA.lng, pointB.lat, pointB.lng);
      if (route) {
        setDistance(route.distanceKm);
        setDuration(route.durationMin);
        setRouteGeometry(route.geometry);
        setFares(calculateFares(route.distanceKm, route.durationMin, selectedTariff));
      }
    } catch (err) {
      console.error('OSRM routing error:', err);
    }
    setLoading(false);
    setMobilePanel('results');
  }, [pointA, pointB, selectedTariff]);

  useEffect(() => {
    if (pointA && pointB) calculate();
  }, [pointA, pointB, selectedTariff]);

  // Handle order selection
  const handleSelectOrder = (order) => {
    setActiveOrder(order);
    setPointA(order.from);
    setPointB(order.to);
    setShowNotification(true);
    setTimeout(() => setShowNotification(false), 3000);
  };

  // Simulate new incoming order
  const simulateNewOrder = () => {
    const newOrder = {
      id: orders.length + 1,
      from: { lat: 55.73 + Math.random() * 0.05, lng: 37.58 + Math.random() * 0.1, name: `ул. ${['Тверская','Арбат','Ленина','Пушкина','Садовая'][Math.floor(Math.random()*5)]}, ${Math.floor(Math.random()*100)+1}` },
      to: { lat: 55.72 + Math.random() * 0.06, lng: 37.55 + Math.random() * 0.15, name: `${['Проспект Мира','Кутузовский проспект','Ленинградское шоссе','Варшавское шоссе'][Math.floor(Math.random()*4)]}, ${Math.floor(Math.random()*200)+1}` },
      status: 'new',
    };
    setOrders(prev => [newOrder, ...prev]);
    setShowNotification(true);
    setTimeout(() => setShowNotification(false), 3000);
  };

  const reset = () => {
    setPointA(null); setPointB(null); setFares([]); setDistance(null); setDuration(null); setRouteGeometry(null); setActiveOrder(null); setMobilePanel('input');
  };

  return (
    <div className="min-h-screen bg-[#0a0a1a]">
      {/* Notification */}
      {showNotification && (
        <div className="fixed top-4 right-4 z-50 animate-fade-up bg-accent text-white px-5 py-3 rounded-xl shadow-2xl shadow-accent/30 flex items-center gap-3">
          <IconBell /> <span className="text-sm font-medium">Новый заказ получен!</span>
          <button onClick={() => setShowNotification(false)} className="ml-2 opacity-70 hover:opacity-100"><IconX /></button>
        </div>
      )}

      {/* Header */}
      <header className="border-b border-border bg-surface/80 backdrop-blur-lg sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-accent rounded-xl flex items-center justify-center text-xl">🚕</div>
            <div>
              <h1 className="text-lg font-bold text-text-primary leading-tight">Taxi Fare Checker</h1>
              <p className="text-xs text-text-secondary">Оценка стоимости для водителей</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={simulateNewOrder}
              className="relative flex items-center gap-2 bg-surface-light hover:bg-accent/10 border border-border hover:border-accent text-text-primary px-4 py-2 rounded-xl text-sm font-medium transition-all">
              <IconBell />
              <span className="hidden sm:inline">Новый заказ</span>
              {orders.filter(o => o.status === 'new').length > 0 && (
                <span className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-accent text-white text-[10px] rounded-full flex items-center justify-center font-bold animate-pulse-ring">
                  {orders.filter(o => o.status === 'new').length}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 py-4">
        <div className="grid lg:grid-cols-12 gap-4">

          {/* LEFT PANEL: Input / Orders */}
          <div className="lg:col-span-4 space-y-4">

            {/* Tabs */}
            <div className="flex bg-surface rounded-xl p-1 border border-border">
              {[{ id: 'manual', label: 'Ручной ввод', icon: <IconSearch /> }, { id: 'orders', label: 'Заказы', icon: <IconBell /> }].map(t => (
                <button key={t.id} onClick={() => setTab(t.id)}
                  className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-medium transition-all ${tab === t.id ? 'bg-accent text-white shadow-lg shadow-accent/20' : 'text-text-secondary hover:text-text-primary'}`}>
                  {t.icon} {t.label}
                </button>
              ))}
            </div>

            {tab === 'manual' ? (
              <div className="bg-surface rounded-xl border border-border p-4 space-y-4 animate-fade-in">
                <h2 className="text-sm font-bold text-text-primary flex items-center gap-2"><IconNavigation /> Маршрут</h2>
                <AddressInput label="Точка А — Откуда" value={pointA} onChange={setPointA} color="#e94560" />
                <div className="flex justify-center"><IconArrowDown /></div>
                <AddressInput label="Точка Б — Куда" value={pointB} onChange={setPointB} color="#00c853" />

                {/* Tariff selector */}
                <div>
                  <label className="text-xs font-medium text-text-secondary mb-2 block">Тариф</label>
                  <div className="grid grid-cols-4 gap-2">
                    {TARIFFS.map(t => (
                      <button key={t.id} onClick={() => setSelectedTariff(t)}
                        className={`py-2 px-1 rounded-lg text-center transition-all text-xs font-medium ${selectedTariff.id === t.id ? 'bg-accent text-white shadow-lg shadow-accent/20 ring-1 ring-accent' : 'bg-surface-light border border-border text-text-secondary hover:text-text-primary hover:border-accent/30'}`}>
                        <div className="text-base mb-0.5">{t.icon}</div>
                        {t.name}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex gap-2">
                  <button onClick={calculate} disabled={!pointA || !pointB || loading}
                    className="flex-1 bg-accent hover:bg-accent-light disabled:opacity-40 disabled:cursor-not-allowed text-white py-3 rounded-xl font-medium text-sm transition-all hover:shadow-lg hover:shadow-accent/30 flex items-center justify-center gap-2">
                    {loading ? <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <><IconSearch /> Рассчитать</>}
                  </button>
                  {fares.length > 0 && (
                    <button onClick={reset} className="px-4 bg-surface-light border border-border text-text-secondary hover:text-text-primary py-3 rounded-xl transition-all">
                      <IconRefresh />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="bg-surface rounded-xl border border-border p-4 space-y-3 animate-fade-in">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-text-primary">Входящие заказы</h2>
                  <button onClick={simulateNewOrder} className="text-xs text-accent hover:text-accent-light flex items-center gap-1"><IconRefresh /> Симуляция</button>
                </div>
                <div className="space-y-2 max-h-[400px] overflow-y-auto">
                  {orders.map(order => (
                    <OrderCard key={order.id} order={order} onSelect={handleSelectOrder} active={activeOrder?.id === order.id} />
                  ))}
                </div>
              </div>
            )}

            {/* Telegram preview */}
            {fares.length > 0 && (
              <div className="hidden lg:block">
                <TelegramPreview fares={fares} distance={distance} duration={duration} pointA={pointA} pointB={pointB} />
              </div>
            )}
          </div>

          {/* CENTER: Map */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-surface rounded-xl border border-border overflow-hidden h-[350px] lg:h-[500px]">
              <MapView pointA={pointA} pointB={pointB} routeGeometry={routeGeometry} />
            </div>

            {/* Route info bar */}
            {distance && (
              <div className="bg-surface rounded-xl border border-border p-4 flex items-center justify-around animate-fade-up">
                <div className="text-center">
                  <div className="flex items-center gap-1 text-text-secondary text-xs mb-1"><IconRoute /> По дорогам</div>
                  <div className="text-xl font-bold text-text-primary">{distance} <span className="text-sm font-normal text-text-secondary">км</span></div>
                </div>
                <div className="w-px h-10 bg-border" />
                <div className="text-center">
                  <div className="flex items-center gap-1 text-text-secondary text-xs mb-1"><IconClock /> Время</div>
                  <div className="text-xl font-bold text-text-primary">~{duration} <span className="text-sm font-normal text-text-secondary">мин</span></div>
                </div>
                <div className="w-px h-10 bg-border" />
                <div className="text-center">
                  <div className="flex items-center gap-1 text-text-secondary text-xs mb-1"><IconZap /> Спрос</div>
                  <div className={`text-xl font-bold ${getSurge() > 1 ? 'text-warning' : 'text-success'}`}>
                    x{getSurge()} <span className="text-sm font-normal text-text-secondary">{getSurge() > 1 ? 'выс.' : 'норм.'}</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT: Fare results */}
          <div className="lg:col-span-3 space-y-4">
            {loading ? (
              <div className="bg-surface rounded-xl border border-border p-4 space-y-3">
                <div className="skeleton h-5 w-32" />
                {[1,2,3,4].map(i => <div key={i} className="skeleton h-20 w-full" />)}
              </div>
            ) : fares.length > 0 ? (
              <div className="bg-surface rounded-xl border border-border p-4 space-y-3 animate-fade-in">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-text-primary flex items-center gap-2">💰 Стоимость поездки</h2>
                  <button onClick={calculate} className="text-xs text-accent hover:text-accent-light flex items-center gap-1"><IconRefresh /> Обновить</button>
                </div>

                <div className="space-y-2">
                  {fares.map((f, i) => <FareCard key={f.id} service={f} index={i} best={i === 0} />)}
                </div>

                {/* Savings indicator */}
                {fares.length >= 2 && (
                  <div className="bg-success/10 border border-success/20 rounded-xl p-3 text-center animate-fade-up" style={{ animationDelay: '500ms' }}>
                    <span className="text-success text-sm font-medium">
                      Экономия до {(fares[fares.length - 1].fare - fares[0].fare).toLocaleString()} ₽ с {fares[0].name}
                    </span>
                  </div>
                )}

                {/* All tariffs comparison */}
                <div className="border-t border-border pt-3">
                  <h3 className="text-xs font-bold text-text-secondary mb-2">Сравнение тарифов ({fares[0]?.name})</h3>
                  <div className="space-y-1">
                    {TARIFFS.map(t => {
                      const f = (fares[0].baseFare + fares[0].perKm * (distance || 0) + fares[0].perMin * (duration || 0)) * t.multiplier * getSurge();
                      const fare = Math.max(fares[0].minFare * t.multiplier, Math.round(f / 10) * 10);
                      return (
                        <div key={t.id} className={`flex justify-between items-center py-1.5 px-2 rounded-lg text-sm ${selectedTariff.id === t.id ? 'bg-accent/10 text-accent' : 'text-text-secondary'}`}>
                          <span>{t.icon} {t.name}</span>
                          <span className="font-medium">{fare.toLocaleString()} ₽</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-surface rounded-xl border border-border p-8 text-center">
                <div className="text-4xl mb-4">🗺</div>
                <h3 className="text-sm font-bold text-text-primary mb-2">Введите маршрут</h3>
                <p className="text-xs text-text-secondary leading-relaxed">
                  Укажите точку А и точку Б, чтобы рассчитать стоимость поездки по всем сервисам такси
                </p>
              </div>
            )}

            {/* Telegram preview on mobile */}
            {fares.length > 0 && (
              <div className="lg:hidden">
                <TelegramPreview fares={fares} distance={distance} duration={duration} pointA={pointA} pointB={pointB} />
              </div>
            )}

            {/* How it works */}
            <div className="bg-surface rounded-xl border border-border p-4">
              <h3 className="text-xs font-bold text-text-secondary mb-3">Как это работает</h3>
              <div className="space-y-3">
                {[
                  { step: '1', text: 'Водитель получает заказ (Точка А → Точка Б)', color: '#e94560' },
                  { step: '2', text: 'Маршрут отправляется в приложение для расчёта', color: '#ffc107' },
                  { step: '3', text: 'Приложение показывает цены всех сервисов', color: '#00c853' },
                  { step: '4', text: 'Данные дублируются в Telegram-бот водителя', color: '#29b6f6' },
                ].map(s => (
                  <div key={s.step} className="flex items-start gap-3">
                    <div className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white flex-shrink-0" style={{ background: s.color }}>{s.step}</div>
                    <span className="text-xs text-text-secondary leading-relaxed">{s.text}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
