'use client';
import { memo, useMemo, useState } from 'react';
import { Ellipse, Group, Image as KImage, Line, Rect } from 'react-konva';
import type Konva from 'konva';
import type { DrawingElement, EditorElement, ImageElement, RegionElement, ShapeElement, TextElement } from '@/types/editor';
import { regionActive } from '@/engine/regions';
import { TextShape } from './TextShape';
import { useCachedImage } from './images';
import { PRIMARY } from './geometry';


export interface NodeHandlers {
  register: (id: string, node: Konva.Group | null) => void;
  onDown: (id: string, e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => void;
  onClick: (id: string, e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => void;
  onDblClick: (id: string) => void;
  onDragStart: (id: string, e: Konva.KonvaEventObject<DragEvent>) => void;
  onDragMove: (id: string, e: Konva.KonvaEventObject<DragEvent>) => void;
  onDragEnd: (id: string, e: Konva.KonvaEventObject<DragEvent>) => void;
}

export interface ElementNodeProps {
  el: EditorElement;
  handlers: NodeHandlers;
  /** Normal select/click interaction (select + text-edit tools). */
  interactive: boolean;
  /** Eraser tool: only drawings listen. */
  eraser: boolean;
  /** The element is being edited by the textarea overlay. */
  editing: boolean;
  /** Page drag should be possible (select tool). */
  canDrag: boolean;
  /** Preview-only node (shape creation draft). */
  ghost?: boolean;
}

const KAPPA_HEAD = 0.45;

function ShapeBody({ el }: { el: ShapeElement }) {
  const w = el.width;
  const h = el.height;
  const fill = el.fill ?? undefined;
  const stroke = el.stroke ?? undefined;
  const sw = el.stroke ? el.strokeWidth : 0;
  const common = { fill, stroke, strokeWidth: sw, strokeEnabled: !!el.stroke && sw > 0, listening: false, perfectDrawEnabled: false } as const;
  switch (el.shape) {
    case 'rect':
      return <Rect width={w} height={h} {...common} />;
    case 'rounded':
      return <Rect width={w} height={h} cornerRadius={Math.max(0, Math.min(el.radius, w / 2, h / 2))} {...common} />;
    case 'ellipse':
    case 'circle':
      return <Ellipse x={w / 2} y={h / 2} radiusX={w / 2} radiusY={h / 2} {...common} />;
    case 'line': {
      return <Line points={[0, h / 2, w, h / 2]} stroke={el.stroke ?? '#000000'} strokeWidth={Math.max(0.1, el.strokeWidth)} listening={false} />;
    }
    case 'arrow': {
      const sw2 = Math.max(0.1, el.strokeWidth);
      const col = el.stroke ?? '#000000';
      const head = Math.min(Math.max(10, sw2 * 4), w);
      const cy = h / 2;
      return (
        <>
          <Line points={[0, cy, w - head * 0.8, cy]} stroke={col} strokeWidth={sw2} listening={false} />
          <Line points={[w, cy, w - head, cy - head * KAPPA_HEAD, w - head, cy + head * KAPPA_HEAD]} closed fill={col} listening={false} />
        </>
      );
    }
  }
}

function ImageBody({ el }: { el: ImageElement }) {
  const img = useCachedImage(el.src);
  if (!img) return <Rect width={el.width} height={el.height} fill="#e5e7eb" listening={false} />;
  return <KImage image={img} width={el.width} height={el.height} listening={false} />;
}

function RegionBody({ el }: { el: RegionElement }) {
  const img = useCachedImage(el.src);
  if (!img) return <Rect width={el.width} height={el.height} fill="#e5e7eb" listening={false} />;
  return <KImage image={img} width={el.width} height={el.height} listening={false} />;
}

function DrawingBody({ el, eraser }: { el: DrawingElement; eraser: boolean }) {
  const pts = useMemo(() => {
    const sx = el.origW ? el.width / el.origW : 1;
    const sy = el.origH ? el.height / el.origH : 1;
    return el.points.map((v, i) => (i % 2 === 0 ? v * sx : v * sy));
  }, [el.points, el.width, el.height, el.origW, el.origH]);
  return (
    <Line
      points={pts}
      stroke={el.stroke}
      strokeWidth={el.strokeWidth}
      lineCap="round"
      lineJoin="round"
      listening={eraser}
      hitStrokeWidth={Math.max(el.strokeWidth, 10)}
    />
  );
}

function ElementNodeImpl({ el, handlers, interactive, eraser, editing, canDrag, ghost }: ElementNodeProps) {
  const [hover, setHover] = useState(false);
  const isText = el.type === 'text';
  const origin = isText ? (el as TextElement).origin : undefined;
  if (origin?.removed || (el.type === 'region' && el.removed)) return null;
  const pristine = !!origin && !origin.dirty;

  const listening = !ghost && (eraser ? el.type === 'drawing' : interactive);
  const draggable = listening && !eraser && canDrag && !el.locked && !editing;
  const w = el.width;
  const h = el.height;

  let body: React.ReactNode = null;
  if (el.type === 'text') {
    // Untouched original text is part of the page raster: draw nothing until it is edited.
    body = pristine ? null : <TextShape el={el} visible={!editing} />;
  } else if (el.type === 'image') body = <ImageBody el={el} />;
  else if (el.type === 'shape') body = <ShapeBody el={el} />;
  else if (el.type === 'region') body = regionActive(el) ? <RegionBody el={el} /> : null;
  else body = <DrawingBody el={el} eraser={eraser} />;

  const hitListening = listening && !eraser;
  return (
    <Group
      ref={(n: Konva.Group | null) => handlers.register(el.id, n)}
      id={el.id}
      name="el"
      x={el.x + w / 2}
      y={el.y + h / 2}
      offsetX={w / 2}
      offsetY={h / 2}
      rotation={el.rotation}
      opacity={el.opacity}
      listening={listening}
      draggable={draggable}
      onMouseDown={(e) => handlers.onDown(el.id, e)}
      onTouchStart={(e) => handlers.onDown(el.id, e)}
      onClick={(e) => handlers.onClick(el.id, e)}
      onTap={(e) => handlers.onClick(el.id, e)}
      onDblClick={() => handlers.onDblClick(el.id)}
      onDblTap={() => handlers.onDblClick(el.id)}
      onDragStart={(e) => handlers.onDragStart(el.id, e)}
      onDragMove={(e) => handlers.onDragMove(el.id, e)}
      onDragEnd={(e) => handlers.onDragEnd(el.id, e)}
      onMouseEnter={pristine && interactive ? () => setHover(true) : undefined}
      onMouseLeave={pristine && interactive ? () => setHover(false) : undefined}
    >
      <Rect width={w} height={h} fill={hover ? 'rgba(37,99,235,0.12)' : 'rgba(0,0,0,0)'} stroke={hover ? PRIMARY : undefined} strokeWidth={hover ? 1 : 0} strokeScaleEnabled={false} listening={hitListening} />
      {body}
    </Group>
  );
}

export const ElementNode = memo(ElementNodeImpl);

/** Opaque cover drawn under every element for edited/removed original text. */
export const MaskRect = memo(function MaskRect({ el }: { el: TextElement }) {
  const o = el.origin!;
  const pad = 0.75;
  const w = o.bbox.width + pad * 2;
  const h = o.bbox.height + pad * 2;
  return (
    <Rect
      x={o.bbox.x + o.bbox.width / 2}
      y={o.bbox.y + o.bbox.height / 2}
      width={w}
      height={h}
      offsetX={w / 2}
      offsetY={h / 2}
      rotation={o.rotation}
      fill={o.maskColor}
      listening={false}
      perfectDrawEnabled={false}
    />
  );
});
