import clsx from 'clsx';
import { RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PanelHeader from '../../ui/PanelHeader';
import Slider from '../../ui/Slider';
import Switch from '../../ui/Switch';
import Text from '../../ui/Text';
import { PanelNotice } from '../../video/LookPanelFrame';
import {
  COLOR_ONLY_VARIATIONS,
  VARIATION_PARAMETERS,
  VARIATION_SECTIONS,
  adjacentVariation,
  selectedVariation,
  useVariationState,
  variationStep,
  variationValue,
  withVariation,
  type VariationParameter,
} from '../editor/VariationsView';
import { debouncedSetHistory, useEditorActions } from '../../../hooks/useEditorActions';
import { useEditorStore } from '../../../store/useEditorStore';
import { useUIStore } from '../../../store/useUIStore';
import { Adjustments } from '../../../utils/adjustments';
import { TextColors, TextVariants, TextWeights } from '../../../types/typography';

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
    const { setUI, variationSkipped } = useUIStore.getState();
    if (isEnabled) {
      setUI({ variationParameter: activeId, variationSkipped: variationSkipped.filter((id) => id !== parameter.id) });
      return;
    }
    setUI({ variationSkipped: [...variationSkipped, parameter.id] });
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

export default function VariationsPanel() {
  const { t } = useTranslation();
  const hasImage = useEditorStore((state) => !!state.selectedImage);
  const { active, skipped } = useVariationState();
  const storedStep = useUIStore((state) => state.variationSteps[active.id]);
  const defaultStep = variationStep(active);

  const handleStepChange = (step: number) => {
    const { setUI, variationSteps } = useUIStore.getState();
    setUI({ variationSteps: { ...variationSteps, [active.id]: Math.round(step) } });
  };

  return (
    <div className="flex flex-col h-full select-none overflow-hidden">
      <PanelHeader title={t('editor.variations.title')} />
      {hasImage ? (
        <div className="grow overflow-y-auto p-3 custom-scrollbar flex flex-col gap-4">
          <Slider
            defaultValue={defaultStep}
            fillOrigin="min"
            label={t('editor.variations.stepSize')}
            max={50}
            min={1}
            onChange={(event) => handleStepChange(Number(event.target.value))}
            step={1}
            suffix="%"
            value={storedStep ?? defaultStep}
          />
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
