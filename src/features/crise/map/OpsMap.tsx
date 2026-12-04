import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css';
import './map.css';
import { ICONS, type CarteFond, type ElementKind, type Geom, type MapElement, type Pt } from './mapApi';

/** Geoman s'appuie sur la variable globale L : chargé une seule fois, après Leaflet. */
let pmReady: Promise<void> | null = null;
function loadGeoman() {
  if (!pmReady) {
    (window as unknown as { L: typeof L }).L = L;
    pmReady = import('@geoman-io/leaflet-geoman-free').then(() => undefined);
  }
  return pmReady;
}

export type Tool = null | 'zone' | 'rectangle' | 'cercle' | 'ligne' | 'icone' | 'texte' | 'edit' | 'drag' | 'remove';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c));
const pt = (ll: L.LatLng): Pt => [Math.round(ll.lat * 100) / 100, Math.round(ll.lng * 100) / 100];

function geomOf(layer: L.Layer, kind: ElementKind): Geom | null {
  if (kind === 'cercle' && layer instanceof L.Circle) return { center: pt(layer.getLatLng()), radius: Math.max(0.5, Math.round(layer.getRadius() * 100) / 100) };
  if ((kind === 'icone' || kind === 'texte') && layer instanceof L.Marker) return { point: pt(layer.getLatLng()) };
  if (kind === 'zone' && layer instanceof L.Polygon) { const r = layer.getLatLngs()[0] as L.LatLng[]; return { points: r.map(pt) }; }
  if (kind === 'ligne' && layer instanceof L.Polyline) return { points: (layer.getLatLngs() as L.LatLng[]).map(pt) };
  return null;
}

function markerIcon(el: Pick<MapElement, 'kind' | 'icon' | 'color' | 'title'>, selected: boolean) {
  if (el.kind === 'texte') {
    return L.divIcon({ className: 'ops-txt-wrap', iconSize: [0, 0],
      html: `<div class="ops-txt${selected ? ' ops-sel' : ''}" style="color:${el.color}">${esc(el.title ?? '')}</div>` });
  }
  const ico = ICONS[el.icon ?? 'point'] ?? ICONS.point!;
  return L.divIcon({ className: 'ops-ico-wrap', iconSize: [34, 34], iconAnchor: [17, 17],
    html: `<div class="ops-ico${selected ? ' ops-sel' : ''}" style="--c:${el.color}"><span>${ico.e}</span></div>${el.title ? `<div class="ops-lbl">${esc(el.title)}</div>` : ''}` });
}

/**
 * Carte opérationnelle : fond d'image en coordonnées pixels (CRS.Simple),
 * zoom et déplacement à la souris ou au doigt, dessin et édition (Geoman).
 */
export default function OpsMap({ fond, fondUrl, elements, tool, selectedId, onSelect, onCreate, onGeomChange, onRemove, onToolDone }: {
  fond: CarteFond; fondUrl: string; elements: MapElement[]; tool: Tool; selectedId: string | null;
  onSelect: (el: MapElement | null) => void; onCreate: (kind: ElementKind, geom: Geom) => void; onGeomChange: (id: string, geom: Geom) => void;
  onRemove: (id: string) => void; onToolDone: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const groupRef = useRef<L.FeatureGroup | null>(null);
  const [ready, setReady] = useState(false);
  const cb = useRef({ onSelect, onCreate, onGeomChange, onRemove, onToolDone, tool });
  cb.current = { onSelect, onCreate, onGeomChange, onRemove, onToolDone, tool };

  // Création de la carte et du fond (Geoman doit être chargé avant la carte).
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let alive = true; let map: L.Map | null = null; let ro: ResizeObserver | null = null;
    void loadGeoman().then(() => {
      if (!alive) return;
      const bounds = L.latLngBounds([0, 0], [fond.height, fond.width]);
      map = L.map(el, { crs: L.CRS.Simple, minZoom: -6, maxZoom: 4, zoomSnap: 0.25, zoomDelta: 0.5, attributionControl: false,
        maxBounds: bounds.pad(0.5), maxBoundsViscosity: 0.8, zoomControl: true });
      L.imageOverlay(fondUrl, bounds, { pmIgnore: true } as L.ImageOverlayOptions).addTo(map);
      map.fitBounds(bounds);
      const m = map;
      groupRef.current = L.featureGroup().addTo(m);
      mapRef.current = m;
      m.on('click', (e: L.LeafletMouseEvent) => {
        const t = cb.current.tool;
        if (t === 'icone' || t === 'texte') { cb.current.onCreate(t, { point: pt(e.latlng) }); cb.current.onToolDone(); }
        else if (!t) cb.current.onSelect(null);
      });
      m.pm.setLang('fr');
      m.pm.setGlobalOptions({ snappable: false, continueDrawing: false, allowSelfIntersection: true });
      m.on('pm:create', (e: { shape: string; layer: L.Layer }) => {
        const kind: ElementKind = e.shape === 'Circle' ? 'cercle' : e.shape === 'Line' ? 'ligne' : 'zone';
        const g = geomOf(e.layer, kind);
        m.removeLayer(e.layer);
        if (g) cb.current.onCreate(kind, g);
        cb.current.onToolDone();
      });
      ro = new ResizeObserver(() => m.invalidateSize());
      ro.observe(el);
      setReady(true);
    });
    return () => { alive = false; ro?.disconnect(); map?.remove(); mapRef.current = null; groupRef.current = null; setReady(false); };
  }, [fond.id, fond.width, fond.height, fondUrl]);

  // Éléments dessinés.
  useEffect(() => {
    const map = mapRef.current; const group = groupRef.current;
    if (!map || !group) return;
    group.clearLayers();
    for (const el of elements) {
      const sel = el.id === selectedId;
      const style = { color: el.color, weight: sel ? 5 : 3, fillColor: el.color, fillOpacity: el.kind === 'zone' || el.kind === 'cercle' ? 0.22 : 0, dashArray: sel ? '6 4' : undefined };
      let layer: L.Layer;
      const g = el.geom as { points?: Pt[]; center?: Pt; radius?: number; point?: Pt };
      if (el.kind === 'zone' && g.points) layer = L.polygon(g.points, style);
      else if (el.kind === 'ligne' && g.points) layer = L.polyline(g.points, style);
      else if (el.kind === 'cercle' && g.center && g.radius) layer = L.circle(g.center, { ...style, radius: g.radius });
      else if (g.point) layer = L.marker(g.point, { icon: markerIcon(el, sel), riseOnHover: true });
      else continue;
      if (el.title && el.kind !== 'texte' && el.kind !== 'icone') (layer as L.Path).bindTooltip(esc(el.title), { sticky: true });
      layer.on('click', (e: L.LeafletMouseEvent) => { if (!cb.current.tool) { L.DomEvent.stopPropagation(e); cb.current.onSelect(el); } });
      const save = () => { const ng = geomOf(layer, el.kind); if (ng) cb.current.onGeomChange(el.id, ng); };
      layer.on('pm:edit', save);
      layer.on('pm:dragend', save);
      layer.on('pm:remove', () => cb.current.onRemove(el.id));
      group.addLayer(layer);
    }
    // Les modes globaux de Geoman ne s'appliquent qu'aux couches présentes : on les réarme.
    if (ready) applyTool(map, cb.current.tool);
  }, [elements, selectedId, ready]);

  // Outil actif.
  useEffect(() => { const map = mapRef.current; if (map && ready) applyTool(map, tool); }, [tool, ready]);

  return <div ref={box} className={`ops-map h-full w-full ${tool === 'icone' || tool === 'texte' ? 'ops-placing' : ''}`} />;
}

function applyTool(map: L.Map, tool: Tool) {
  const pm = map.pm;
  pm.disableDraw();
  if (pm.globalEditModeEnabled()) pm.disableGlobalEditMode();
  if (pm.globalDragModeEnabled()) pm.disableGlobalDragMode();
  if (pm.globalRemovalModeEnabled()) pm.disableGlobalRemovalMode();
  const path = { color: '#dc2626', fillColor: '#dc2626', fillOpacity: 0.2, weight: 3 };
  if (tool === 'zone') pm.enableDraw('Polygon', { pathOptions: path });
  else if (tool === 'rectangle') pm.enableDraw('Rectangle', { pathOptions: path });
  else if (tool === 'cercle') pm.enableDraw('Circle', { pathOptions: path });
  else if (tool === 'ligne') pm.enableDraw('Line', { pathOptions: path });
  else if (tool === 'edit') pm.enableGlobalEditMode({ allowSelfIntersection: true });
  else if (tool === 'drag') pm.enableGlobalDragMode();
  else if (tool === 'remove') pm.enableGlobalRemovalMode();
}
