import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { ImageOff, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Button from '../../ui/Button';
import { isPreviewInterrupted, renderPreviewUrl } from '../../ui/PreviewThumbnail';
import { debouncedSetHistory, useEditorActions } from '../../../hooks/useEditorActions';
import { useEditorStore } from '../../../store/useEditorStore';
import { useUIStore } from '../../../store/useUIStore';
import { Panel } from '../../../types/ui';
import {
  Adjustments,
  BasicAdjustment,
  ColorAdjustment,
  DetailsAdjustment,
  getActiveTools,
} from '../../../utils/adjustments';
import { getDevicePixelRatio } from '../../../utils/displayScale';
import {
  getRelativeWhiteBalance,
  resolveWhiteBalance,
  withKelvinWhiteBalance,
  type WhiteBalance,
} from '../../../utils/whiteBalance';

export const VARIATION_SECTIONS = [
  {
    id: 'basic',
    label: 'editor.adjustments.sections.basic',
    parameters: [
      { id: BasicAdjustment.Exposure, label: 'adjustments.basic.exposure', tool: 'basic' },
      { id: BasicAdjustment.Contrast, label: 'adjustments.basic.contrast', tool: 'basic' },
      { id: BasicAdjustment.Highlights, label: 'adjustments.basic.highlights', tool: 'basic' },
      { id: BasicAdjustment.Shadows, label: 'adjustments.basic.shadows', tool: 'basic' },
      { id: BasicAdjustment.Whites, label: 'adjustments.basic.whites', tool: 'basic' },
      { id: BasicAdjustment.Blacks, label: 'adjustments.basic.blacks', tool: 'basic' },
      { id: BasicAdjustment.Brightness, label: 'adjustments.basic.brightness', tool: 'basic' },
    ],
  },
  {
    id: 'color',
    label: 'editor.adjustments.sections.color',
    parameters: [
      { id: ColorAdjustment.Temperature, label: 'adjustments.color.temperature', tool: 'whiteBalance' },
      { id: ColorAdjustment.Tint, label: 'adjustments.color.tint', tool: 'whiteBalance' },
      { id: ColorAdjustment.Vibrance, label: 'adjustments.color.vibrance', tool: 'colorPresence' },
      { id: ColorAdjustment.Saturation, label: 'adjustments.color.saturation', tool: 'colorPresence' },
    ],
  },
  {
    id: 'details',
    label: 'editor.adjustments.sections.details',
    parameters: [
      { id: DetailsAdjustment.Sharpness, label: 'adjustments.details.sharpness', tool: 'sharpening' },
      { id: DetailsAdjustment.Clarity, label: 'adjustments.details.clarity', tool: 'presence' },
      { id: DetailsAdjustment.Dehaze, label: 'adjustments.details.dehaze', tool: 'presence' },
      { id: DetailsAdjustment.Structure, label: 'adjustments.details.structure', tool: 'presence' },
    ],
  },
] as const;

const VARIATION_PARAMETERS = VARIATION_SECTIONS.flatMap((section) => [...section.parameters]);
type VariationParameter = (typeof VARIATION_PARAMETERS)[number];

const BUTTON_CLASS = 'h-8 py-0! px-3! text-sm! font-medium!';
const GRID_SIZE = 3;
const STEP = 0.2;
const TILE_OFFSETS = Array.from(
  { length: GRID_SIZE * GRID_SIZE },
  (_, index) => index - (GRID_SIZE * GRID_SIZE - 1) / 2,
);

const roundValue = (value: number) => Math.round(value * 100) / 100;

const tileValue = (center: number, offset: number, step: number, max: number) => {
  const value = roundValue(center + offset * step);
  if (offset === 0 || Math.abs(value) <= max) return value;
  return roundValue(Math.abs(value) - step) < max ? Math.sign(value) * max : null;
};

let renderQueue = Promise.resolve();

const isWhiteBalance = (id: string): id is keyof WhiteBalance =>
  id === ColorAdjustment.Temperature || id === ColorAdjustment.Tint;

const variationValue = (
  adjustments: Adjustments,
  { id }: VariationParameter,
  asShotWhiteBalance: WhiteBalance | undefined,
): number => (isWhiteBalance(id) ? getRelativeWhiteBalance(asShotWhiteBalance, adjustments)[id] : adjustments[id] || 0);

const withVariation = (
  adjustments: Adjustments,
  { id, tool }: VariationParameter,
  asShotWhiteBalance: WhiteBalance | undefined,
  value: number,
): Adjustments => {
  const activeTools = getActiveTools(adjustments);
  const next = {
    ...adjustments,
    activeTools: activeTools[tool] === false ? { ...activeTools, [tool]: true } : activeTools,
  };
  if (isWhiteBalance(id) && asShotWhiteBalance && adjustments.whiteBalance) {
    const target = resolveWhiteBalance(asShotWhiteBalance, { temperature: 0, tint: 0, [id]: value });
    return withKelvinWhiteBalance(next, {
      ...resolveWhiteBalance(asShotWhiteBalance, adjustments),
      [id]: target[id],
    });
  }
  return { ...next, [id]: value };
};

interface VariationTileProps {
  isSelected: boolean;
  label: string;
  onSelect(): void;
  parameter: VariationParameter;
  value: number;
}

function VariationTile({ isSelected, label, onSelect, parameter, value }: VariationTileProps) {
  const adjustments = useEditorStore((state) => state.adjustments);
  const isReady = useEditorStore((state) => !!state.selectedImage?.isReady);
  const asShotWhiteBalance = useEditorStore((state) => state.selectedImage?.asShotWhiteBalance);
  const originalSize = useEditorStore((state) => state.originalSize);
  const [url, setUrl] = useState<string | null>();

  useEffect(() => {
    if (!isReady) return;
    let isCurrent = true;
    renderQueue = renderQueue.then(async () => {
      if (!isCurrent) return;
      try {
        const size = Math.round((window.screen.width * getDevicePixelRatio()) / GRID_SIZE);
        const rendered = await renderPreviewUrl(withVariation(adjustments, parameter, asShotWhiteBalance, value), size);
        if (isCurrent) setUrl(rendered);
        else URL.revokeObjectURL(rendered);
      } catch (err) {
        if (!isCurrent || isPreviewInterrupted(err)) return;
        console.error('Failed to render variation:', err);
        setUrl(null);
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [adjustments, asShotWhiteBalance, isReady, originalSize, parameter, value]);

  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  return (
    <button
      className={clsx(
        'relative min-w-0 min-h-0 rounded-md overflow-hidden bg-bg-primary flex items-center justify-center ring-2 transition-shadow',
        isSelected ? 'ring-accent' : 'ring-transparent hover:ring-border-color',
      )}
      onClick={onSelect}
    >
      {url ? (
        <img src={url} alt={label} className="absolute inset-0 w-full h-full object-contain" draggable={false} />
      ) : url === null ? (
        <ImageOff size={20} className="text-text-secondary" />
      ) : (
        <Loader2 size={20} className="animate-spin text-text-secondary" />
      )}
      <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-black/30 text-white text-xs backdrop-blur-xs shadow-md">
        {label}
      </span>
    </button>
  );
}

function VariationsGrid({ parameter }: { parameter: VariationParameter }) {
  const { t, i18n } = useTranslation();
  const { setAdjustments } = useEditorActions();
  const current = useEditorStore((state) =>
    variationValue(state.adjustments, parameter, state.selectedImage?.asShotWhiteBalance),
  );
  const isReady = useEditorStore((state) => !!state.selectedImage?.isReady);
  const asShotWhiteBalance = useEditorStore((state) => state.selectedImage?.asShotWhiteBalance);
  const [selection, setSelection] = useState<{ from: number; value: number } | null>(null);

  const isStopScale = parameter.id === BasicAdjustment.Exposure || parameter.id === BasicAdjustment.Brightness;
  const max = isStopScale ? 5 : 100;
  const percentBase = isStopScale ? 1 : 100;
  const center = selection?.from === current ? selection.value : current;
  const percent = new Intl.NumberFormat(i18n.language, {
    maximumFractionDigits: 0,
    signDisplay: 'exceptZero',
    style: 'percent',
  });

  const handleNext = () => {
    const next = VARIATION_PARAMETERS[VARIATION_PARAMETERS.indexOf(parameter) + 1];
    if (center !== current) {
      debouncedSetHistory.flush();
      setAdjustments((prev: Adjustments) => withVariation(prev, parameter, asShotWhiteBalance, center));
      debouncedSetHistory.flush();
    }
    const { setPanel, setUI } = useUIStore.getState();
    setUI({ variationParameter: (next ?? VARIATION_PARAMETERS[0]!).id });
    if (!next) setPanel(Panel.Adjustments);
  };

  return (
    <div className="absolute inset-0 z-50 flex flex-col gap-2 p-2 bg-bg-secondary">
      <div
        className="grow min-h-0 grid gap-2"
        style={{
          gridTemplateColumns: `repeat(${GRID_SIZE}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${GRID_SIZE}, minmax(0, 1fr))`,
        }}
      >
        {TILE_OFFSETS.map((offset) => {
          const value = tileValue(center, offset, STEP * percentBase, max);
          return value === null ? (
            <div key={`empty${offset}`} />
          ) : (
            <VariationTile
              key={value}
              isSelected={offset === 0}
              label={percent.format(value / percentBase)}
              onSelect={() => setSelection({ from: current, value })}
              parameter={parameter}
              value={value}
            />
          );
        })}
      </div>
      <div className="flex justify-end gap-2 shrink-0">
        <Button
          className={`bg-surface text-text-primary ${BUTTON_CLASS}`}
          onClick={() => setSelection({ from: current, value: 0 })}
          disabled={!isReady || center === 0}
        >
          {t('adjustments.basic.reset')}
        </Button>
        <Button className={BUTTON_CLASS} onClick={handleNext} disabled={!isReady}>
          {t('editor.variations.next')}
        </Button>
      </div>
    </div>
  );
}

export default function VariationsView() {
  const path = useEditorStore((state) => state.selectedImage?.path);
  const parameterId = useUIStore((state) => state.variationParameter);
  const parameter = VARIATION_PARAMETERS.find(({ id }) => id === parameterId)!;

  return <VariationsGrid key={`${path}:${parameterId}`} parameter={parameter} />;
}
