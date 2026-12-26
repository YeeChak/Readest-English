export type AnnotationToolType =
  | 'copy'
  | 'copylink'
  | 'highlight'
  | 'annotate'
  | 'search'
  | 'dictionary'
  | 'contextdictionary'
  | 'xray'
  | 'systemdictionary'
  | 'vocabulary'
  | 'translate'
  | 'syntax'
  | 'tts'
  | 'share';

// A toolbar entry: a tool, or a separator that groups the tools around it.
export type AnnotationToolbarItem = AnnotationToolType | 'separator';
