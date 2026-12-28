import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import PanelHeader from '../../ui/PanelHeader';
import Text from '../../ui/Text';
import { PanelNotice } from '../../video/LookPanelFrame';
import { VARIATION_SECTIONS } from '../editor/VariationsView';
import { useEditorStore } from '../../../store/useEditorStore';
import { useUIStore } from '../../../store/useUIStore';
import { TextColors, TextVariants, TextWeights } from '../../../types/typography';

export default function VariationsPanel() {
  const { t } = useTranslation();
  const hasImage = useEditorStore((state) => !!state.selectedImage);
  const parameter = useUIStore((state) => state.variationParameter);
  const setUI = useUIStore((state) => state.setUI);

  return (
    <div className="flex flex-col h-full select-none overflow-hidden">
      <PanelHeader title={t('editor.variations.title')} />
      {hasImage ? (
        <div className="grow overflow-y-auto p-3 custom-scrollbar flex flex-col gap-4">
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
              {section.parameters.map(({ id, label }) => (
                <button
                  key={id}
                  className={clsx(
                    'w-full px-3 py-2 rounded-md text-sm font-medium text-left transition-colors',
                    id === parameter
                      ? 'bg-accent text-button-text'
                      : 'bg-surface text-text-secondary hover:bg-card-active hover:text-text-primary',
                  )}
                  onClick={() => setUI({ variationParameter: id })}
                >
                  {t(label)}
                </button>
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
