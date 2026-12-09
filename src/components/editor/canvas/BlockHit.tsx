'use client';
import { memo, useState } from 'react';
import { Group, Rect } from 'react-konva';
import type Konva from 'konva';
import type { TextBlock } from '@/types/editor';
import { PRIMARY } from './geometry';

interface Props {
  block: TextBlock;
  onActivate: (block: TextBlock, edit: boolean) => void;
  /** Pointer pressed on the block: select it and start moving it if the pointer drags. */
  onPress: (block: TextBlock, ev: MouseEvent | TouchEvent) => void;
  setCursor: (c: string) => void;
}

/** Invisible hit area over an ORIGINAL text block that has not been materialised yet. */
export const BlockHit = memo(function BlockHit({ block, onActivate, onPress, setCursor }: Props) {
  const [hover, setHover] = useState(false);
  const { bbox } = block;
  const pad = 1;
  const w = bbox.width + pad * 2;
  const h = bbox.height + pad * 2;
  const stop = (e: Konva.KonvaEventObject<Event>) => { e.cancelBubble = true; };
  return (
    <Group x={bbox.x + bbox.width / 2} y={bbox.y + bbox.height / 2} offsetX={w / 2} offsetY={h / 2} rotation={block.rotation}>
      <Rect
        width={w}
        height={h}
        fill={hover ? 'rgba(37,99,235,0.10)' : 'rgba(0,0,0,0)'}
        stroke={hover ? PRIMARY : undefined}
        strokeWidth={hover ? 1 : 0}
        strokeScaleEnabled={false}
        onMouseEnter={() => { setHover(true); setCursor('text'); }}
        onMouseLeave={() => { setHover(false); setCursor(''); }}
        onMouseDown={(e) => { stop(e); onPress(block, e.evt as MouseEvent); }}
        onTouchStart={(e) => { stop(e); onPress(block, e.evt as TouchEvent); }}
        onClick={(e) => { stop(e); onActivate(block, false); }}
        onTap={(e) => { stop(e); onActivate(block, false); }}
        onDblClick={(e) => { stop(e); onActivate(block, true); }}
        onDblTap={(e) => { stop(e); onActivate(block, true); }}
      />
    </Group>
  );
});
