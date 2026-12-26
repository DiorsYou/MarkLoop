import { useEffect, useState } from 'react';
import type { CardHighlight, HighlightStyle } from '@learning-os/shared';
import {
  Check,
  MessageSquare,
  Sparkles,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkbenchI18n, type WorkbenchMessageKey } from './workbenchI18n';

export type HighlightColor = CardHighlight['color'];

export const HIGHLIGHT_COLORS: Array<{
  color: HighlightColor;
  labelKey: WorkbenchMessageKey;
  swatchHex: string;
  btnFill: string;
}> = [
  { color: 'yellow', labelKey: 'markdown.pen.yellow', swatchHex: '#FFE77A', btnFill: 'fill-cream' },
  { color: 'mint', labelKey: 'markdown.pen.mint', swatchHex: '#C8F2DC', btnFill: 'fill-mint' },
  { color: 'coral', labelKey: 'markdown.pen.coral', swatchHex: '#FFD5CB', btnFill: 'fill-coral' },
  { color: 'sky', labelKey: 'markdown.pen.sky', swatchHex: '#CBE8FF', btnFill: 'fill-sky' },
];

export const HIGHLIGHT_STYLES: Array<{
  id: HighlightStyle;
  labelKey: WorkbenchMessageKey;
}> = [
  { id: 'highlight', labelKey: 'markdown.style.highlight' },
  { id: 'underline', labelKey: 'markdown.style.underline' },
  { id: 'wavy', labelKey: 'markdown.style.wavy' },
];

export interface FloatingBubbleCoords {
  top: number;
  left: number;
  placement: 'above' | 'below';
}

export interface SelectionHighlightBubbleProps {
  selectedText: string;
  coords: FloatingBubbleCoords;
  activeStyle: HighlightStyle;
  onStyleChange: (style: HighlightStyle) => void;
  onApplyHighlight: (
    color: HighlightColor,
    style: HighlightStyle,
    note?: string
  ) => void;
  onAskAi: (text: string) => void;
  onPinSticky: (text: string) => void;
  onClose: () => void;
}

export function SelectionHighlightBubble({
  selectedText,
  coords,
  activeStyle,
  onStyleChange,
  onApplyHighlight,
  onAskAi,
  onPinSticky,
  onClose,
}: SelectionHighlightBubbleProps) {
  const { t } = useWorkbenchI18n();
  const [noteMode, setNoteMode] = useState(false);
  const [noteColor, setNoteColor] = useState<HighlightColor>('yellow');
  const [noteDraft, setNoteDraft] = useState('');
  const [justPinned, setJustPinned] = useState(false);

  useEffect(() => {
    setNoteMode(false);
    setNoteDraft('');
    setJustPinned(false);
  }, [selectedText]);

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    onApplyHighlight(noteColor, activeStyle, noteDraft.trim() || undefined);
  };

  return (
    <div
      data-ink-overlay="true"
      onMouseDown={(e) => {
        // Keep selection intact when clicking buttons, but allow typing in note input
        if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
          e.preventDefault();
        }
      }}
      style={{
        top: coords.top,
        left: coords.left,
        transform:
          coords.placement === 'above'
            ? 'translate(-50%, -100%)'
            : 'translate(-50%, 0)',
      }}
      className="absolute z-40 rounded-2xl border-2 border-current fill-paper shadow-[3px_3px_0_var(--shadow-ink)] p-1.5 flex flex-col gap-1.5 max-w-[320px] min-w-[235px]"
    >
      {/* Row 1: 4 Colors + 3 Styles */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          {HIGHLIGHT_COLORS.map((pen) => (
            <button
              key={pen.color}
              type="button"
              onClick={() => {
                if (noteMode) {
                  setNoteColor(pen.color);
                } else {
                  onApplyHighlight(pen.color, activeStyle);
                }
              }}
              title={t('markdown.highlightTitle', { color: t(pen.labelKey) })}
              aria-label={t(pen.labelKey)}
              className={`w-5 h-5 rounded-full border-[1.5px] border-current cursor-pointer transition-transform hover:scale-110 ${
                noteMode && noteColor === pen.color
                  ? 'ring-2 ring-current ring-offset-1'
                  : ''
              }`}
              style={{ backgroundColor: pen.swatchHex }}
            />
          ))}
        </div>

        <div className="flex items-center gap-0.5">
          {HIGHLIGHT_STYLES.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => onStyleChange(st.id)}
              className={`px-1.5 py-0.5 rounded-md border text-[10px] font-black cursor-pointer ${
                activeStyle === st.id
                  ? 'border-current fill-cream'
                  : 'border-transparent opacity-70 hover:opacity-100'
              }`}
            >
              {t(st.labelKey)}
            </button>
          ))}
        </div>
      </div>

      {/* Row 2: Actions (Write Note | Ask AI | Pin Sticky) OR Inline Note Input */}
      {noteMode ? (
        <form onSubmit={handleSaveNote} className="flex flex-col gap-1.5 pt-0.5">
          <input
            type="text"
            autoFocus
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setNoteMode(false);
              }
            }}
            placeholder={t('markdown.notePlaceholder')}
            className="w-full rounded-lg border-[1.5px] border-current fill-paper px-2 py-1 text-xs font-bold focus:outline-none"
          />
          <div className="flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => setNoteMode(false)}
              className="px-2 py-0.5 rounded-lg border border-current/60 fill-paper text-[10.5px] font-bold cursor-pointer"
            >
              {t('markdown.noteCancel')}
            </button>
            <button
              type="submit"
              className="px-2.5 py-0.5 rounded-lg border-[1.5px] border-current fill-mint text-[10.5px] font-black cursor-pointer"
            >
              {t('markdown.noteSave')}
            </button>
          </div>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-1 pt-0.5 border-t border-dashed border-current/25">
          <button
            type="button"
            onClick={() => setNoteMode(true)}
            className="px-2 py-0.5 rounded-lg border border-current/55 fill-paper hover:bg-[var(--fill-cream)] text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
          >
            <MessageSquare className="w-3 h-3 shrink-0" />
            {t('markdown.addNoteBtn')}
          </button>
          <button
            type="button"
            onClick={() => onAskAi(selectedText)}
            className="px-2 py-0.5 rounded-lg border border-current/55 fill-sky hover:brightness-95 text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
          >
            <Sparkles className="w-3 h-3 shrink-0" />
            {t('markdown.askAiBtn')}
          </button>
          <button
            type="button"
            onClick={() => {
              onPinSticky(selectedText);
              setJustPinned(true);
            }}
            className={`px-2 py-0.5 rounded-lg border border-current/55 text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer ${
              justPinned ? 'fill-mint' : 'fill-paper hover:bg-[var(--fill-cream)]'
            }`}
          >
            {justPinned ? (
              <>
                <Check className="w-3 h-3 shrink-0" />
                {t('markdown.pinnedStickyDone')}
              </>
            ) : (
              <>
                <StickyNote className="w-3 h-3 shrink-0" />
                {t('markdown.pinStickyBtn')}
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('markdown.noteCancel')}
            className="p-0.5 rounded hover:bg-black/10 cursor-pointer shrink-0"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  );
}

export interface HighlightInspectorPopoverProps {
  highlight: CardHighlight;
  coords: FloatingBubbleCoords;
  onUpdate: (patch: Partial<Pick<CardHighlight, 'color' | 'style' | 'note'>>) => void;
  onDelete: () => void;
  onAskAi: (highlight: CardHighlight) => void;
  onClose: () => void;
}

export function HighlightInspectorPopover({
  highlight,
  coords,
  onUpdate,
  onDelete,
  onAskAi,
  onClose,
}: HighlightInspectorPopoverProps) {
  const { t } = useWorkbenchI18n();
  const [noteDraft, setNoteDraft] = useState(highlight.note ?? '');

  useEffect(() => {
    setNoteDraft(highlight.note ?? '');
  }, [highlight.id, highlight.note]);

  const currentStyle: HighlightStyle = highlight.style ?? 'highlight';

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdate({ note: noteDraft.trim() || undefined });
    onClose();
  };

  return (
    <div
      data-ink-overlay="true"
      onClick={(e) => e.stopPropagation()}
      style={{
        top: coords.top,
        left: coords.left,
        transform:
          coords.placement === 'above'
            ? 'translate(-50%, -100%)'
            : 'translate(-50%, 0)',
      }}
      className="absolute z-40 rounded-2xl border-2 border-current fill-paper shadow-[3px_3px_0_var(--shadow-ink)] p-2.5 flex flex-col gap-2 w-[285px] max-w-[92%]"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-black leading-snug line-clamp-2 opacity-85 border-l-2 border-current pl-1.5">
          {highlight.text}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('markdown.noteCancel')}
          className="p-0.5 rounded hover:bg-black/10 cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Color & Style Quick Switcher */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          {HIGHLIGHT_COLORS.map((pen) => (
            <button
              key={pen.color}
              type="button"
              onClick={() => onUpdate({ color: pen.color })}
              title={t(pen.labelKey)}
              className={`w-4 h-4 rounded-full border-[1.5px] border-current cursor-pointer ${
                highlight.color === pen.color
                  ? 'ring-2 ring-current ring-offset-1'
                  : 'opacity-75 hover:opacity-100'
              }`}
              style={{ backgroundColor: pen.swatchHex }}
            />
          ))}
        </div>

        <div className="flex items-center gap-0.5">
          {HIGHLIGHT_STYLES.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => onUpdate({ style: st.id })}
              className={`px-1.5 py-0.5 rounded-md border text-[10px] font-black cursor-pointer ${
                currentStyle === st.id
                  ? 'border-current fill-cream'
                  : 'border-transparent opacity-70 hover:opacity-100'
              }`}
            >
              {t(st.labelKey)}
            </button>
          ))}
        </div>
      </div>

      {/* Editable Margin Note */}
      <form onSubmit={handleSave} className="space-y-1.5">
        <textarea
          value={noteDraft}
          onChange={(e) => setNoteDraft(e.target.value)}
          rows={2}
          placeholder={t('markdown.notePlaceholder')}
          className="w-full rounded-lg border-[1.5px] border-current fill-paper px-2 py-1.5 text-xs font-bold leading-snug resize-none focus:outline-none"
        />
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onAskAi(highlight)}
              className="px-2 py-1 rounded-lg border border-current/60 fill-sky text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              {t('markdown.askAiBtn')}
            </button>
            <button
              type="button"
              onClick={onDelete}
              title={t('markdown.noteDelete')}
              aria-label={t('markdown.noteDelete')}
              className="p-1 rounded-lg border border-current/55 fill-paper hover:bg-[var(--fill-coral)] cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
          <button
            type="submit"
            className="px-2.5 py-1 rounded-lg border-[1.5px] border-current fill-mint text-[10.5px] font-black cursor-pointer"
          >
            {t('markdown.noteSave')}
          </button>
        </div>
      </form>
    </div>
  );
}
