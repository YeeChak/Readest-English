import clsx from 'clsx';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { useTranslation } from '@/hooks/useTranslation';
import { useCommandPalette } from '@/components/command-palette';
import { RiFontSize, RiShareLine } from 'react-icons/ri';
import { RiDashboardLine, RiTranslate2 } from 'react-icons/ri';
import { VscSymbolColor } from 'react-icons/vsc';
import { PiDotsThreeVerticalBold, PiRobot, PiSpeakerHigh } from 'react-icons/pi';
import { LiaHandPointerSolid } from 'react-icons/lia';
import { IoAccessibilityOutline } from 'react-icons/io5';
import { MdArrowBackIosNew, MdChevronRight, MdClose, MdExpandMore } from 'react-icons/md';
import { FiSearch } from 'react-icons/fi';
import { getDirFromUILanguage } from '@/utils/rtl';
import { getCommandPaletteShortcut } from '@/services/environment';
import { getSettingsItemPanel } from '@/services/commandRegistry';
import FontPanel from './FontPanel';
import LayoutPanel from './LayoutPanel';
import ThemePanel from './ThemePanel';
import IntegrationsPanel from './IntegrationsPanel';
import Dropdown from '@/components/Dropdown';
import Dialog from '@/components/Dialog';
import DialogMenu from './DialogMenu';
import ControlPanel from './ControlPanel';
import LangPanel from './LangPanel';
import MiscPanel from './MiscPanel';
import AIPanel from './AIPanel';
import TTSPanel from './TTSPanel';
import {
  SettingsSubPageBackScope,
  stepBackSettingsSubPage,
  trackSettingsScroll,
} from './settingsSubPageBack';

export type SettingsPanelType =
  | 'Font'
  | 'Layout'
  | 'Theme'
  | 'Control'
  | 'TTS'
  | 'Language'
  | 'AI'
  | 'Integrations'
  | 'Custom';
export type SettingsPanelPanelProp = {
  bookKey: string;
  onRegisterReset: (resetFn: () => void) => void;
};

// Where Settings was left, kept for this app run only so reopening the dialog
// returns to the same spot on the same panel.
let savedScroll: { panel: SettingsPanelType; top: number } | null = null;

// Test-only reset for the module-level runtime cache.
export const resetSettingsScrollPosition = () => {
  savedScroll = null;
};

type TabConfig = {
  tab: SettingsPanelType;
  icon: React.ElementType;
  label: string;
  disabled?: boolean;
};

const SettingsDialog: React.FC<{ bookKey: string }> = ({ bookKey }) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const closeIconSize = useResponsiveSize(16);
  const [isRtl] = useState(() => getDirFromUILanguage() === 'rtl');
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [scrollDirection, setScrollDirection] = useState<1 | -1 | null>(null);
  const {
    setFontPanelView,
    setSettingsDialogOpen,
    activeSettingsItemId,
    setActiveSettingsItemId,
    requestedPanel,
    setRequestedPanel,
  } = useSettingsStore();
  const { open: openCommandPalette } = useCommandPalette();

  const handleOpenCommandPalette = () => {
    openCommandPalette();
    setSettingsDialogOpen(false);
  };

  const tabConfig = [
    {
      tab: 'Font',
      icon: RiFontSize,
      label: _('Font'),
    },
    {
      tab: 'Layout',
      icon: RiDashboardLine,
      label: _('Layout'),
    },
    {
      tab: 'Theme',
      icon: VscSymbolColor,
      label: _('Theme'),
    },
    {
      tab: 'Control',
      icon: LiaHandPointerSolid,
      label: _('Behavior'),
    },
    {
      tab: 'Language',
      icon: RiTranslate2,
      label: _('Language'),
    },
    {
      tab: 'Integrations',
      icon: RiShareLine,
      label: _('Integrations'),
    },
    {
      tab: 'AI',
      icon: PiRobot,
      label: _('AI Assistant'),
    },
    {
      tab: 'TTS',
      icon: PiSpeakerHigh,
      label: _('TTS'),
    },
    {
      tab: 'Custom',
      icon: IoAccessibilityOutline,
      label: _('Custom'),
    },
  ] as TabConfig[];

  const [activePanel, setActivePanel] = useState<SettingsPanelType>(() => {
    // Deep-link: if a caller asked for a specific panel before opening the
    // dialog, honor that for the initial state. The store-clear lives in
    // a useEffect below so we never call a zustand setter during render
    // (would warn "Cannot update a component while rendering another").
    if (requestedPanel && tabConfig.some((tab) => tab.tab === requestedPanel)) {
      return requestedPanel as SettingsPanelType;
    }
    const lastPanel = localStorage.getItem('lastConfigPanel');
    if (lastPanel && tabConfig.some((tab) => tab.tab === lastPanel)) {
      return lastPanel as SettingsPanelType;
    }
    return 'Font' as SettingsPanelType;
  });

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const scroller = panel?.closest<HTMLElement>('[data-overlayscrollbars-contents]');
    if (!panel || !scroller) return;
    // Cleanup records the panel being left, so only a fresh open of the same
    // panel restores; switching tabs starts the new panel at the top.
    const top = savedScroll?.panel === activePanel ? savedScroll.top : 0;

    // OverlayScrollbars initializes deferred, so on open the scroller cannot
    // take a position yet. Hide the panel until it becomes the viewport.
    let observer: MutationObserver | null = null;
    const apply = () => {
      if (!scroller.hasAttribute('data-overlayscrollbars-viewport')) return false;
      scroller.scrollTop = top;
      panel.style.visibility = '';
      observer?.disconnect();
      observer = null;
      return true;
    };
    if (!apply() && top) {
      panel.style.visibility = 'hidden';
      observer = new MutationObserver(apply);
      observer.observe(scroller, { attributeFilter: ['data-overlayscrollbars-viewport'] });
    }
    const untrackSubPages = trackSettingsScroll(scroller);

    return () => {
      untrackSubPages();
      if (observer) observer.disconnect();
      else savedScroll = { panel: activePanel, top: scroller.scrollTop };
      panel.style.visibility = '';
    };
  }, [activePanel]);

  // Android WebView does not rubber-band nested scrollers. Move only the
  // Settings content at its edges; the header and sheet stay in place.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || !appService?.isAndroidApp) return;
    let pull: { x: number; y: number; edge: number; viewport: HTMLElement } | null = null;

    const finish = () => {
      pull = null;
      panel.style.transition = 'transform 0.3s cubic-bezier(0.22, 1, 0.36, 1)';
      panel.style.transform = '';
    };
    const start = (event: TouchEvent) => {
      finish();
      if (
        event.touches.length !== 1 ||
        document.documentElement.dataset['eink'] === 'true' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      )
        return;
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable]')) return;
      // A nested scroller keeps its own gestures.
      for (let el: HTMLElement | null = target; el && el !== panel; el = el.parentElement) {
        const style = getComputedStyle(el);
        if (
          (el.scrollHeight > el.clientHeight && /auto|scroll/.test(style.overflowY)) ||
          (el.scrollWidth > el.clientWidth && /auto|scroll/.test(style.overflowX))
        )
          return;
      }
      const viewport = panel.closest<HTMLElement>('[data-overlayscrollbars-viewport]');
      if (!viewport || viewport.scrollHeight <= viewport.clientHeight) return;
      const edge =
        viewport.scrollTop <= 0
          ? 1
          : viewport.scrollTop >= viewport.scrollHeight - viewport.clientHeight - 1
            ? -1
            : 0;
      if (!edge) return;
      const touch = event.touches[0]!;
      pull = { x: touch.clientX, y: touch.clientY, edge, viewport };
    };
    const move = (event: TouchEvent) => {
      if (!pull) return;
      if (event.touches.length !== 1) {
        finish();
        return;
      }
      const touch = event.touches[0]!;
      const dx = touch.clientX - pull.x;
      const dy = touch.clientY - pull.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) || dy * pull.edge <= 0) {
        finish();
        return;
      }
      const { viewport, edge } = pull;
      if (
        edge === 1
          ? viewport.scrollTop > 0
          : viewport.scrollTop < viewport.scrollHeight - viewport.clientHeight - 1
      ) {
        finish();
        return;
      }
      if (event.cancelable) event.preventDefault();
      const offset = edge * 96 * (1 - Math.exp((-0.35 * Math.abs(dy)) / 96));
      panel.style.transition = 'none';
      panel.style.transform = `translateY(${offset}px)`;
    };
    panel.addEventListener('touchstart', start, { passive: true });
    panel.addEventListener('touchmove', move, { passive: false });
    panel.addEventListener('touchend', finish);
    panel.addEventListener('touchcancel', finish);
    return () => {
      panel.removeEventListener('touchstart', start);
      panel.removeEventListener('touchmove', move);
      panel.removeEventListener('touchend', finish);
      panel.removeEventListener('touchcancel', finish);
      panel.style.transition = '';
      panel.style.transform = '';
    };
  }, [appService?.isAndroidApp, activePanel]);

  // Clear the deep-link request after the initial render has consumed it,
  // so the next dialog open doesn't stick on the same panel. Effect runs
  // once on mount; subsequent callers must call setRequestedPanel before
  // opening the dialog again.
  useEffect(() => {
    if (requestedPanel) setRequestedPanel(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSetActivePanel = (tab: SettingsPanelType) => {
    setActivePanel(tab);
    setFontPanelView('main-fonts');
    localStorage.setItem('lastConfigPanel', tab);
  };

  // sync localStorage and fontPanelView when activePanel changes
  const activePanelRef = useRef(activePanel);
  useEffect(() => {
    if (activePanelRef.current !== activePanel) {
      activePanelRef.current = activePanel;
      setFontPanelView('main-fonts');
      localStorage.setItem('lastConfigPanel', activePanel);
    }
  }, [activePanel, setFontPanelView]);

  const [resetFunctions, setResetFunctions] = useState<
    Record<SettingsPanelType, (() => void) | null>
  >({
    Font: null,
    Layout: null,
    Theme: null,
    Control: null,
    TTS: null,
    Language: null,
    AI: null,
    Integrations: null,
    Custom: null,
  });

  const registerResetFunction = (panel: SettingsPanelType, resetFn: () => void) => {
    setResetFunctions((prev) => ({ ...prev, [panel]: resetFn }));
  };

  const handleResetCurrentPanel = () => {
    const resetFn = resetFunctions[activePanel];
    if (resetFn) {
      resetFn();
    }
  };

  const handleClose = () => {
    setSettingsDialogOpen(false);
  };

  // Escape, Android Back and the mobile back arrow leave one level at a time:
  // a sub-page (Manage Fonts, Voice Library, an integrations form…) steps back
  // to the panel it was opened from, and only the panel itself closes the
  // dialog. See settingsSubPageBack.tsx.
  const handleBack = () => {
    if (stepBackSettingsSubPage()) return;
    handleClose();
  };

  // handle activeSettingsItemId: switch to correct panel and scroll to item
  useEffect(() => {
    if (!activeSettingsItemId) return;

    const targetPanel = getSettingsItemPanel(activeSettingsItemId);
    if (targetPanel && targetPanel !== activePanel) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- panel switch based on external navigation is intended
      setActivePanel(targetPanel);
    }

    // scroll to item after panel renders
    let observer: MutationObserver | null = null;
    const timeoutId = setTimeout(() => {
      const element = panelRef.current?.querySelector(
        `[data-setting-id="${activeSettingsItemId}"]`,
      );
      const scroller = element?.closest('[data-overlayscrollbars-contents]');
      const reveal = () => {
        if (scroller && !scroller.hasAttribute('data-overlayscrollbars-viewport')) return false;
        observer?.disconnect();
        if (element) {
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
          element.classList.add('settings-highlight');
          setTimeout(() => element.classList.remove('settings-highlight'), 2000);
        }
        setActiveSettingsItemId(null);
        return true;
      };
      // OverlayScrollbars initializes deferred, so on open the scroller cannot scroll yet: wait
      // until it becomes the viewport.
      if (!reveal() && scroller) {
        observer = new MutationObserver(reveal);
        observer.observe(scroller, { attributeFilter: ['data-overlayscrollbars-viewport'] });
      }
    }, 100);

    return () => {
      clearTimeout(timeoutId);
      observer?.disconnect();
    };
  }, [activeSettingsItemId, activePanel, setActiveSettingsItemId]);

  useEffect(() => {
    setFontPanelView('main-fonts');
  }, [setFontPanelView]);

  // Keep the current item visible after a deep link or window resize.
  useLayoutEffect(() => {
    const container = tabsRef.current;
    if (!container) return;
    const active = container.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    const updateScrollState = () => {
      const overflow = container.scrollWidth - container.clientWidth;
      const remaining = overflow - Math.abs(container.scrollLeft);
      // Removing the button at the end would resize the strip and reveal the active item again.
      setScrollDirection(overflow <= 1 ? null : remaining > 1 ? 1 : -1);
    };
    const reveal = () => {
      active?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
      updateScrollState();
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(container);
    container.addEventListener('scroll', updateScrollState, { passive: true });
    return () => {
      observer.disconnect();
      container.removeEventListener('scroll', updateScrollState);
    };
  }, [activePanel]);

  const navigatePanels = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const tabs = Array.from(event.currentTarget.querySelectorAll('button'));
    if (!(event.target instanceof HTMLButtonElement)) return;
    const current = tabs.indexOf(event.target);
    if (current < 0) return;
    const vertical = getComputedStyle(event.currentTarget).flexDirection === 'column';
    const next = vertical ? 'ArrowDown' : isRtl ? 'ArrowLeft' : 'ArrowRight';
    const prev = vertical ? 'ArrowUp' : isRtl ? 'ArrowRight' : 'ArrowLeft';
    const target =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabs.length - 1
          : event.key === next
            ? (current + 1) % tabs.length
            : event.key === prev
              ? (current + tabs.length - 1) % tabs.length
              : -1;
    if (target < 0) return;
    event.preventDefault();
    event.stopPropagation();
    tabs[target]?.focus();
  };

  const handleScrollTabs = () => {
    const container = tabsRef.current;
    if (!container || !scrollDirection) return;
    const amount = scrollDirection === 1 ? container.clientWidth * 0.7 : -container.scrollWidth;
    container.scrollBy({ left: isRtl ? -amount : amount });
  };

  const currentPanel = tabConfig.find((tab) => tab.tab === activePanel);

  const windowControls = (
    <div className='flex h-full items-center justify-end gap-x-2'>
      <button
        onClick={handleOpenCommandPalette}
        aria-label={_('Search Settings')}
        title={`${_('Search Settings')} (${getCommandPaletteShortcut()})`}
        className='btn btn-ghost flex h-8 min-h-8 w-8 items-center justify-center p-0'
      >
        <FiSearch />
      </button>
      <Dropdown
        label={_('Settings Menu')}
        className='dropdown-bottom dropdown-end'
        buttonClassName='btn btn-ghost h-8 min-h-8 w-8 p-0 flex items-center justify-center'
        toggleButton={<PiDotsThreeVerticalBold />}
      >
        <DialogMenu
          bookKey={bookKey}
          activePanel={activePanel}
          onReset={handleResetCurrentPanel}
          resetLabel={
            currentPanel ? _('Reset {{settings}}', { settings: currentPanel.label }) : undefined
          }
        />
      </Dropdown>
      <button
        onClick={handleClose}
        aria-label={_('Close')}
        className={
          'bg-base-300/65 eink:bg-transparent btn btn-ghost btn-circle hidden h-6 min-h-6 w-6 p-0 sm:flex'
        }
      >
        <MdClose size={closeIconSize} />
      </button>
    </div>
  );

  return (
    <Dialog
      isOpen={true}
      onClose={handleClose}
      // Back steps out of a sub-page before it closes the dialog.
      onBack={handleBack}
      // Settings sits in the overlay z-index scale (see ModalPortal.tsx) below the
      // modal layer (z-120) so a modal opened from inside Settings (e.g. Add
      // OPDS Catalog) renders on top. !important beats the Dialog's hardcoded z-50.
      className='modal-open z-[110]!'
      bgClassName={bookKey ? 'sm:bg-black/20!' : 'sm:bg-black/50!'}
      boxClassName={clsx(
        'preferences-window sm:min-w-[520px] overflow-hidden not-eink:bg-base-200',
        appService?.isMobile && 'sm:max-w-[90%] sm:w-3/4',
      )}
      contentClassName='preferences-body'
      snapHeight={appService?.isMobile ? 0.7 : undefined}
      // Settings panels can be tall (Layout / Color especially); native
      // scrollbars vanish on Android/iOS webviews, so use OverlayScrollbars
      // to keep a visible, theme-aware track on every platform.
      useOverlayScroll
      header={
        <div className='preferences-head flex w-full flex-col items-center'>
          <div className='-mt-2 relative flex w-full items-center justify-center pb-2 sm:hidden'>
            <button
              tabIndex={-1}
              aria-label={_('Back')}
              onClick={handleBack}
              className={
                // Like every sheet, only full height shows the back chevron (#8643);
                // resting short, the handle and backdrop close it.
                'btn btn-ghost btn-circle absolute start-3 hidden h-8 min-h-8 w-8 hover:bg-transparent focus:outline-hidden group-data-[full-height=true]/sheet:flex'
              }
            >
              <MdArrowBackIosNew className='rtl:-scale-x-100' />
            </button>
            <div className='preferences-picker relative flex min-h-10 max-w-[45%] items-center gap-1 rounded-lg px-1'>
              <span aria-hidden='true' className='tab-title truncate text-base font-semibold'>
                {currentPanel?.label}
              </span>
              <MdExpandMore className='shrink-0' aria-hidden='true' />
              <select
                aria-label={_('Settings Panels')}
                className='absolute inset-0 h-full w-full cursor-pointer opacity-0'
                value={activePanel}
                onChange={(event) => handleSetActivePanel(event.target.value as SettingsPanelType)}
              >
                {tabConfig
                  .filter((t) => !t.disabled)
                  .map(({ tab, label }) => (
                    <option key={tab} value={tab}>
                      {label}
                    </option>
                  ))}
              </select>
            </div>
            <div className='absolute end-0'>{windowControls}</div>
          </div>
          <div className='preferences-nav flex w-full flex-row items-center justify-between'>
            <div className='preferences-caption hidden'>{_('Settings')}</div>
            <div
              ref={tabsRef}
              // Dialog stops bubbling key events before React's delegated listener.
              onKeyDownCapture={navigatePanels}
              role='group'
              aria-label={_('Settings Panels') + ' - ' + (currentPanel?.label || '')}
              className={clsx(
                'dialog-tabs ms-1 flex h-11 min-w-0 w-full items-center gap-1 overflow-x-auto sm:ms-0',
              )}
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
            >
              {tabConfig
                .filter((t) => !t.disabled)
                .map(({ tab, icon: Icon, label }) => (
                  <button
                    key={tab}
                    data-tab={tab}
                    aria-label={label}
                    aria-pressed={activePanel === tab}
                    title={label}
                    className={clsx(
                      'btn btn-ghost text-base-content btn-sm shrink-0 gap-1.5 pointer-coarse:min-h-10 pointer-coarse:min-w-10 px-2 max-[350px]:px-1',
                      activePanel === tab ? 'btn-active eink-bordered' : '',
                    )}
                    onClick={() => handleSetActivePanel(tab)}
                  >
                    <Icon className='me-0' />
                    <span className={clsx('truncate', activePanel !== tab && 'sm:hidden')}>
                      {label}
                    </span>
                  </button>
                ))}
            </div>
            {scrollDirection && (
              <button
                type='button'
                onClick={handleScrollTabs}
                aria-label={_('Scroll tabs')}
                title={_('Scroll tabs')}
                tabIndex={-1}
                className='preferences-next btn btn-ghost btn-circle flex h-8 min-h-8 w-8 shrink-0 items-center justify-center p-0'
              >
                <MdChevronRight
                  className={clsx('rtl:-scale-x-100', scrollDirection === -1 && 'rotate-180')}
                />
              </button>
            )}
            <div className='preferences-actions hidden sm:flex'>
              <span className='preferences-section hidden truncate'>{currentPanel?.label}</span>
              {windowControls}
            </div>
          </div>
        </div>
      }
    >
      <SettingsSubPageBackScope>
        <div
          ref={panelRef}
          role='group'
          aria-label={`${_(currentPanel?.label || '')} - ${_('Settings')}`}
        >
          {activePanel === 'Font' && (
            <FontPanel
              bookKey={bookKey}
              onRegisterReset={(fn) => registerResetFunction('Font', fn)}
            />
          )}
          {activePanel === 'Layout' && (
            <LayoutPanel
              bookKey={bookKey}
              onRegisterReset={(fn) => registerResetFunction('Layout', fn)}
            />
          )}
          {activePanel === 'Theme' && (
            <ThemePanel
              bookKey={bookKey}
              onRegisterReset={(fn) => registerResetFunction('Theme', fn)}
            />
          )}
          {activePanel === 'Control' && (
            <ControlPanel
              bookKey={bookKey}
              onRegisterReset={(fn) => registerResetFunction('Control', fn)}
            />
          )}
          {activePanel === 'TTS' && (
            <TTSPanel
              bookKey={bookKey}
              onRegisterReset={(fn) => registerResetFunction('TTS', fn)}
            />
          )}
          {activePanel === 'Language' && (
            <LangPanel
              bookKey={bookKey}
              onRegisterReset={(fn) => registerResetFunction('Language', fn)}
            />
          )}
          {activePanel === 'AI' && <AIPanel />}
          {activePanel === 'Integrations' && <IntegrationsPanel />}
          {activePanel === 'Custom' && (
            <MiscPanel
              bookKey={bookKey}
              onRegisterReset={(fn) => registerResetFunction('Custom', fn)}
            />
          )}
        </div>
      </SettingsSubPageBackScope>
    </Dialog>
  );
};

export default SettingsDialog;
