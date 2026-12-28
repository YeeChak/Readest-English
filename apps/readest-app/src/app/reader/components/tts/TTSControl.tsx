import clsx from 'clsx';
import React, { useEffect, useState } from 'react';
import { useThemeStore } from '@/store/themeStore';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { useTTSControl } from '@/app/reader/hooks/useTTSControl';
import { useTTSDownloads } from '@/app/reader/hooks/useTTSDownloads';
import { Insets } from '@/types/misc';
import { eventDispatcher } from '@/utils/event';
import TTSMiniPlayer from './TTSMiniPlayer';
import { useMiniPlayerAutoHide } from './useMiniPlayerAutoHide';

interface TTSControlProps {
  bookKey: string;
  gridInsets: Insets;
}

// Keep speech commands and background-session adoption available at all
// times. Only a live session needs the controls and the download queue.
const TTSControl: React.FC<TTSControlProps> = (props) => {
  const [showPlayerSheet, setShowPlayerSheet] = useState(false);
  const hidePlayerSheet = React.useCallback(() => setShowPlayerSheet(false), []);
  const tts = useTTSControl({ bookKey: props.bookKey, onRequestHidePanel: hidePlayerSheet });
  if (!tts.showIndicator && !tts.isTTSActive && !tts.showBackToCurrentTTSLocation) return null;
  return (
    <PlaybackControls
      {...props}
      tts={tts}
      showPlayerSheet={showPlayerSheet}
      setShowPlayerSheet={setShowPlayerSheet}
    />
  );
};

interface PlaybackControlsProps extends TTSControlProps {
  tts: ReturnType<typeof useTTSControl>;
  showPlayerSheet: boolean;
  setShowPlayerSheet: (open: boolean) => void;
}

const PlaybackControls = ({
  bookKey,
  gridInsets,
  tts,
  showPlayerSheet,
  setShowPlayerSheet,
}: PlaybackControlsProps) => {
  const _ = useTranslation();
  const safeTop = useThemeStore((s) => s.safeAreaInsets?.top || 0);
  const viewSettings = useReaderStore((s) => s.getViewSettings(bookKey));
  const savedSkip = useSettingsStore((s) => s.settings.ttsNarrationSkipSeconds);
  const [PlayerSheet, setPlayerSheet] = useState<typeof import('./TTSPlayerSheet').default>();
  const [miniPlayerHovered, setMiniPlayerHovered] = useState(false);
  const [shouldMountBackButton, setShouldMountBackButton] = useState(false);
  const [isBackButtonVisible, setIsBackButtonVisible] = useState(false);

  // Keep transport and Stop usable until the full player is ready. A failed
  // chunk can be requested again without interrupting speech.
  useEffect(() => {
    if (!showPlayerSheet || PlayerSheet) return;
    let closed = false;
    void import('./TTSPlayerSheet').then(
      ({ default: Sheet }) => {
        if (!closed) setPlayerSheet(() => Sheet);
      },
      () => {
        if (closed) return;
        setShowPlayerSheet(false);
        eventDispatcher.dispatch('toast', {
          message: _('Could not open the audio player. Please try again.'),
          type: 'error',
        });
      },
    );
    return () => {
      closed = true;
    };
  }, [showPlayerSheet, PlayerSheet, setShowPlayerSheet, _]);

  const downloads = useTTSDownloads(
    bookKey,
    tts.getController,
    showPlayerSheet,
    tts.ttsClientsInited,
  );
  const activeSectionIndex = tts.ttsSectionIndex;

  const isEink = viewSettings?.isEink ?? false;
  const playerStyle = viewSettings?.ttsPlayerStyle ?? 'full';
  const hasTimeline = tts.ttsClientsInited && tts.handleSupportsPlaybackInfo();
  const audioTransport = tts.ttsClientsInited && tts.audioTransport;
  // Recorded narration can trade the paragraph steps for a time skip, in both
  // players, once the reader has set an interval (#8083).
  const skipInterval =
    tts.ttsClientsInited &&
    tts.supportsNarrationTimeSkip &&
    savedSkip &&
    Number.isSafeInteger(savedSkip) &&
    savedSkip >= 1
      ? savedSkip
      : undefined;
  // A paired audiobook knows only the chapter playing, so it has no passage to
  // highlight (#6060). Both players offer Highlight on the same terms (#8498).
  const handleHighlight = tts.getController()?.supportsPassageHighlight
    ? tts.handleHighlight
    : undefined;
  const miniPlayerMounted = tts.showIndicator && (!showPlayerSheet || !PlayerSheet);
  const buffering = !tts.ttsClientsInited || tts.buffering;
  const miniPlayerVisible = useMiniPlayerAutoHide(
    bookKey,
    playerStyle,
    miniPlayerMounted,
    buffering,
    miniPlayerHovered || showPlayerSheet,
  );
  // A card unmounted under the pointer (the sheet replaced it) never reports
  // pointerleave: drop the hold, or the card would never auto-hide again.
  useEffect(() => {
    if (!miniPlayerMounted) setMiniPlayerHovered(false);
  }, [miniPlayerMounted]);

  // Paragraph Mode covers the page and follows the voice by itself, with its own
  // pill in this one's place. The page behind it can fall behind.
  const showBackButton = tts.showBackToCurrentTTSLocation && !viewSettings?.paragraphMode?.enabled;

  useEffect(() => {
    if (!shouldMountBackButton) {
      if (showBackButton) setShouldMountBackButton(true);
      return;
    }
    if (showBackButton) {
      const fadeInTimeout = setTimeout(() => {
        setIsBackButtonVisible(true);
      }, 10);
      return () => clearTimeout(fadeInTimeout);
    } else {
      setIsBackButtonVisible(false);
      const unmountTimeout = setTimeout(() => {
        setShouldMountBackButton(false);
      }, 300);
      return () => clearTimeout(unmountTimeout);
    }
  }, [showBackButton, shouldMountBackButton]);

  // The full player opens whenever the mini player shows, even while the
  // clients initialize: it fills in its voices once they are ready.
  const handleExpand = () => {
    tts.refreshTtsLang();
    setShowPlayerSheet(true);
  };

  const handleStop = () => {
    eventDispatcher.dispatch('tts-stop', { bookKey });
  };

  return (
    <>
      {shouldMountBackButton && (
        <div
          className={clsx(
            'absolute left-1/2 top-0 z-50 -translate-x-1/2',
            'transition-opacity duration-300',
            isBackButtonVisible ? 'opacity-100' : 'opacity-0',
            safeTop ? '' : 'py-1',
          )}
          style={{
            top: `${safeTop}px`,
          }}
        >
          <button
            onClick={tts.handleBackToCurrentTTSLocation}
            className={clsx(
              'not-eink:bg-base-300 eink-bordered whitespace-nowrap rounded-full px-4 py-2 font-sans text-sm shadow-lg',
              safeTop ? 'h-11' : 'h-9',
            )}
          >
            {_('Back to Read Aloud')}
          </button>
        </div>
      )}
      {/* One surface at a time: the sheet replaces the mini player while open.
          Mounts on showIndicator alone so the card appears the moment the
          session starts, before the TTS clients finish initializing. */}
      {miniPlayerMounted && (
        <TTSMiniPlayer
          bookKey={bookKey}
          isPlaying={tts.isPlaying}
          buffering={buffering}
          isEink={isEink}
          visible={miniPlayerVisible}
          hasTimeline={hasTimeline}
          audioTransport={audioTransport}
          timeoutTimestamp={tts.timeoutTimestamp}
          chapterRemainingSec={tts.chapterRemainingSec}
          gridInsets={gridInsets}
          onTogglePlay={tts.handleTogglePlay}
          onBackward={tts.handleBackward}
          onForward={tts.handleForward}
          skipInterval={skipInterval}
          onSeekRelative={tts.handleSeekRelative}
          onStop={handleStop}
          onExpand={handleExpand}
          onHighlight={handleHighlight}
          onGetPlaybackInfo={tts.handleGetPlaybackInfo}
          onPointerHoverChange={setMiniPlayerHovered}
        />
      )}
      {showPlayerSheet && PlayerSheet && (
        <PlayerSheet
          bookKey={bookKey}
          isOpen={showPlayerSheet}
          clientsReady={tts.ttsClientsInited}
          ttsLang={tts.ttsLang}
          isPlaying={tts.isPlaying}
          hasTimeline={hasTimeline}
          audioTransport={audioTransport}
          timeoutOption={tts.timeoutOption}
          timeoutTimestamp={tts.timeoutTimestamp}
          chapterRemainingSec={tts.chapterRemainingSec}
          onClose={() => setShowPlayerSheet(false)}
          onTogglePlay={tts.handleTogglePlay}
          onBackward={tts.handleBackward}
          onForward={tts.handleForward}
          onHighlight={handleHighlight}
          loopState={tts.loopState}
          onToggleLoop={tts.handleToggleLoop}
          onGetLyricLoopRange={tts.handleGetLyricLoopRange}
          onSetRate={tts.handleSetRate}
          onGetVoices={tts.handleGetVoices}
          onSetVoice={tts.handleSetVoice}
          onGetVoiceId={tts.handleGetVoiceId}
          voiceId={tts.voiceId}
          onSelectTimeout={tts.handleSelectTimeout}
          onSeek={tts.handleSeekTo}
          onSeekRelative={tts.handleSeekRelative}
          onSeekPreview={tts.handleSeekPreview}
          onGetPlaybackInfo={tts.handleGetPlaybackInfo}
          supportsLyrics={tts.supportsLyrics}
          supportsNarrationTimeSkip={tts.supportsNarrationTimeSkip}
          skipInterval={skipInterval}
          buffering={tts.buffering}
          onGetLyrics={tts.handleGetLyrics}
          onGetActiveIndex={tts.handleGetLyricActiveIndex}
          onGetLyricPage={tts.handleGetLyricPage}
          onPlayFromLyric={tts.handlePlayFromLyric}
          downloads={downloads}
          activeSectionIndex={activeSectionIndex}
        />
      )}
    </>
  );
};

export default React.memo(TTSControl);
