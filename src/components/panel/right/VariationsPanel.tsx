import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import debounce from 'lodash.debounce';
import { RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PanelHeader from '../../ui/PanelHeader';
import Slider, { type SliderChangeEvent } from '../../ui/Slider';
import Switch from '../../ui/Switch';
import Text from '../../ui/Text';
import { PanelNotice } from '../../video/LookPanelFrame';
import {
  COLOR_ONLY_VARIATIONS,
  DEFAULT_GRID_SIZE,
  VARIATION_PARAMETERS,
  VARIATION_SECTIONS,
  adjacentVariation,
  defaultVariationStep,
  selectedVariation,
  useVariationColumns,
  useVariationRows,
  useVariationState,
  useVariationStep,
  variationValue,
  withVariation,
  type VariationParameter,
} from '../editor/VariationsView';
import { debouncedSetHistory, useEditorActions } from '../../../hooks/useEditorActions';
import { useSettingsStore } from '../../../store/useSettingsStore';
import { useEditorStore } from '../../../store/useEditorStore';
import { useUIStore } from '../../../store/useUIStore';
import { AppSettings } from '../../../types/settings';
import { Adjustments } from '../../../utils/adjustments';
import { TextColors, TextVariants, TextWeights } from '../../../types/typography';

const SAVE_DELAY_MS = 200;

interface VariationRowProps {
  activeId: VariationParameter['id'];
  parameter: VariationParameter;
  skipped: string[];
}

function VariationRow({ activeId, parameter, skipped }: VariationRowProps) {
  const { t } = useTranslation();
  const { setAdjustments } = useEditorActions();
  const isActive = parameter.id === activeId;
  const isSkipped = skipped.includes(parameter.id);
  const isOnlyOne = VARIATION_PARAMETERS.every(
    ({ id }) => id === parameter.id || skipped.includes(id) || COLOR_ONLY_VARIATIONS.includes(id),
  );
  const isUnavailable = useEditorStore(
    (state) => !!state.adjustments.monochromeEnabled && COLOR_ONLY_VARIATIONS.includes(parameter.id),
  );
  const selection = useUIStore((state) => (isActive ? state.variationSelection : null));
  const isReady = useEditorStore((state) => !!state.selectedImage?.isReady);
  const value = useEditorStore((state) =>
    variationValue(state.adjustments, parameter, state.selectedImage?.asShotWhiteBalance),
  );

  const handleReset = () => {
    if (value !== 0) {
      const asShotWhiteBalance = useEditorStore.getState().selectedImage?.asShotWhiteBalance;
      debouncedSetHistory.flush();
      setAdjustments((prev: Adjustments) => ({
        ...withVariation(prev, parameter, asShotWhiteBalance, 0),
        activeTools: prev.activeTools,
      }));
      debouncedSetHistory.flush();
    }
    if (isActive) useUIStore.getState().setUI({ variationSelection: null });
  };

  const handleToggle = (isEnabled: boolean) => {
    const { setUI } = useUIStore.getState();
    const { appSettings, handleSettingsChange } = useSettingsStore.getState();
    if (!appSettings) return;
    const stored = appSettings.variationSkipped ?? [];
    if (isEnabled) {
      setUI({ variationParameter: activeId });
      void handleSettingsChange({ ...appSettings, variationSkipped: stored.filter((id) => id !== parameter.id) });
      return;
    }
    void handleSettingsChange({ ...appSettings, variationSkipped: [...stored, parameter.id] });
    const next = adjacentVariation(parameter, 1, skipped) ?? adjacentVariation(parameter, -1, skipped);
    if (isActive && next) setUI({ variationParameter: next.id });
  };

  return (
    <div className="flex items-center gap-1">
      <button
        className={clsx(
          'grow min-w-0 truncate px-3 py-2 rounded-md text-sm font-medium text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
          isActive
            ? 'bg-accent text-button-text'
            : 'bg-surface text-text-secondary enabled:hover:bg-card-active enabled:hover:text-text-primary',
        )}
        disabled={isSkipped}
        onClick={() => useUIStore.getState().setUI({ variationParameter: parameter.id })}
      >
        {t(parameter.label)}
      </button>
      <button
        className="p-2 rounded-full hover:bg-surface disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        disabled={!isReady || (value === 0 && selectedVariation(selection, value) === 0)}
        onClick={handleReset}
        data-tooltip={t('adjustments.basic.reset')}
      >
        <RotateCcw size={16} />
      </button>
      <label>
        <span className="sr-only">{t(parameter.label)}</span>
        <Switch checked={!isSkipped} disabled={isUnavailable || (!isSkipped && isOnlyOne)} onChange={handleToggle} />
      </label>
    </div>
  );
}

interface SettingSliderProps {
  defaultValue: number;
  label: string;
  max: number;
  min: number;
  onSave(value: number): Partial<AppSettings>;
  step: number;
  suffix?: string;
  value: number;
}

function SettingSlider({ min, onSave, step, value: savedValue, ...props }: SettingSliderProps) {
  const [value, setValue] = useState(savedValue);
  const save = useMemo(
    () =>
      debounce((changes: Partial<AppSettings>) => {
        const { appSettings, handleSettingsChange } = useSettingsStore.getState();
        if (appSettings) void handleSettingsChange({ ...appSettings, ...changes });
      }, SAVE_DELAY_MS),
    [],
  );

  useEffect(() => () => save.flush(), [save]);

  const handleChange = (event: SliderChangeEvent) => {
    const next = min + Math.round((Number(event.target.value) - min) / step) * step;
    setValue(next);
    save(onSave(next));
  };

  return <Slider {...props} fillOrigin="min" min={min} onChange={handleChange} step={step} value={value} />;
}

export default function VariationsPanel() {
  const { t } = useTranslation();
  const hasImage = useEditorStore((state) => !!state.selectedImage);
  const { active, skipped } = useVariationState();
  const step = useVariationStep(active);
  const columns = useVariationColumns();
  const rows = useVariationRows();

  return (
    <div className="flex flex-col h-full select-none overflow-hidden">
      <PanelHeader title={t('editor.variations.title')} />
      {hasImage ? (
        <div className="grow overflow-y-auto p-3 custom-scrollbar flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <SettingSlider
              key={active.id}
              defaultValue={defaultVariationStep(active)}
              label={t('editor.variations.stepSize')}
              max={50}
              min={1}
              onSave={(value) => ({
                variationSteps: { ...useSettingsStore.getState().appSettings?.variationSteps, [active.id]: value },
              })}
              step={1}
              suffix="%"
              value={step}
            />
            <SettingSlider
              defaultValue={DEFAULT_GRID_SIZE}
              label={t('editor.variations.columns')}
              max={9}
              min={1}
              onSave={(value) => ({ variationColumns: value })}
              step={2}
              value={columns}
            />
            <SettingSlider
              defaultValue={DEFAULT_GRID_SIZE}
              label={t('editor.variations.rows')}
              max={9}
              min={1}
              onSave={(value) => ({ variationRows: value })}
              step={2}
              value={rows}
            />
          </div>
          {VARIATION_SECTIONS.map((section) => (
            <div key={section.id} className="flex flex-col gap-1.5">
              <Text
                variant={TextVariants.small}
                color={TextColors.primary}
                weight={TextWeights.semibold}
                className="uppercase tracking-wider px-1"
              >
                {t(section.label)}
              </Text>
              {section.parameters.map((parameter) => (
                <VariationRow key={parameter.id} activeId={active.id} parameter={parameter} skipped={skipped} />
              ))}
            </div>
          ))}
        </div>
      ) : (
        <PanelNotice message="editor.ai.noImageSelected" />
      )}
    </div>
  );
}
