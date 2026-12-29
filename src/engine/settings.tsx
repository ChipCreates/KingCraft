import React, { createContext, useContext, useEffect, useState } from 'react';
import { LevelId, StyleId } from './types';

export type BoardThemeId = 'tournament' | 'walnut' | 'slate' | 'contrast';
export type ColorPreference = 'w' | 'b' | 'random';
export type TimeControlId =
  | 'unlimited'
  | 'bullet-3-2'
  | 'blitz-5-3'
  | 'rapid-10-5'
  | 'rapid-15-10'
  | 'classical-30-0';

export interface TimeControlConfig {
  id: TimeControlId;
  label: string;
  shortLabel: string;
  initialMs: number;
  incrementMs: number;
  pgnTag: string;
}

export const TIME_CONTROLS: Record<TimeControlId, TimeControlConfig> = {
  unlimited: {
    id: 'unlimited',
    label: 'Unlimited (No Clock)',
    shortLabel: 'Unlimited',
    initialMs: 0,
    incrementMs: 0,
    pgnTag: '-',
  },
  'bullet-3-2': {
    id: 'bullet-3-2',
    label: 'Bullet 3 + 2',
    shortLabel: '3+2',
    initialMs: 180_000,
    incrementMs: 2_000,
    pgnTag: '180+2',
  },
  'blitz-5-3': {
    id: 'blitz-5-3',
    label: 'Blitz 5 + 3',
    shortLabel: '5+3',
    initialMs: 300_000,
    incrementMs: 3_000,
    pgnTag: '300+3',
  },
  'rapid-10-5': {
    id: 'rapid-10-5',
    label: 'Rapid 10 + 5',
    shortLabel: '10+5',
    initialMs: 600_000,
    incrementMs: 5_000,
    pgnTag: '600+5',
  },
  'rapid-15-10': {
    id: 'rapid-15-10',
    label: 'Rapid 15 + 10',
    shortLabel: '15+10',
    initialMs: 900_000,
    incrementMs: 10_000,
    pgnTag: '900+10',
  },
  'classical-30-0': {
    id: 'classical-30-0',
    label: 'Classical 30 + 0',
    shortLabel: '30+0',
    initialMs: 1_800_000,
    incrementMs: 0,
    pgnTag: '1800+0',
  },
};

export const DEFAULT_STUN_SERVER = 'stun:stun.l.google.com:19302';

export interface AppSettings {
  soundEnabled: boolean;
  boardTheme: BoardThemeId;
  showCoordinates: boolean;
  showLegalMoves: boolean;
  pieceAnimations: boolean;
  defaultLevelId: LevelId;
  botStyle: StyleId;
  premoveEnabled: boolean;
  keyboardEntry: boolean;
  defaultColor: ColorPreference;
  timeControlId: TimeControlId;
  gameSeed: number;
  showLiveConfidencePrompt: boolean;
  remoteStunUrl: string;
  remoteTurnUrl: string;
  remoteTurnUsername: string;
  remoteTurnCredential: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  soundEnabled: true,
  boardTheme: 'tournament',
  showCoordinates: true,
  showLegalMoves: true,
  pieceAnimations: true,
  defaultLevelId: 'casual',
  botStyle: 'balanced',
  premoveEnabled: true,
  keyboardEntry: true,
  defaultColor: 'w',
  timeControlId: 'rapid-15-10',
  gameSeed: 2026,
  showLiveConfidencePrompt: true,
  remoteStunUrl: DEFAULT_STUN_SERVER,
  remoteTurnUrl: '',
  remoteTurnUsername: '',
  remoteTurnCredential: '',
};

export const BOARD_THEMES: Record<
  BoardThemeId,
  {
    label: string;
    shortLabel: string;
    light: string;
    dark: string;
    lastLight: string;
    lastDark: string;
    frameBg: string;
    frameBorder: string;
    frameCoord: string;
    coordLight: string;
    coordDark: string;
  }
> = {
  tournament: {
    label: 'Tournament Green',
    shortLabel: 'Tournament',
    light: 'bg-[#EEEED2]',
    dark: 'bg-[#5D8252]',
    lastLight: 'bg-[#E5B84B]',
    lastDark: 'bg-[#C9A03C]',
    frameBg: 'bg-[#5A3821]',
    frameBorder: 'border-[#3D2414]',
    frameCoord: 'text-[#EEEED2]',
    coordLight: 'text-[#4B6B42]',
    coordDark: 'text-[#EEEED2]',
  },
  walnut: {
    label: 'Classic Walnut',
    shortLabel: 'Classic',
    light: 'bg-[#F0D9B5]',
    dark: 'bg-[#9E6B43]',
    lastLight: 'bg-[#E5B84B]',
    lastDark: 'bg-[#C49635]',
    frameBg: 'bg-[#4A2C18]',
    frameBorder: 'border-[#311B0D]',
    frameCoord: 'text-[#F0D9B5]',
    coordLight: 'text-[#784F2E]',
    coordDark: 'text-[#F0D9B5]',
  },
  slate: {
    label: 'Studio Navy',
    shortLabel: 'Studio',
    light: 'bg-[#D8E5F8]',
    dark: 'bg-[#4E6991]',
    lastLight: 'bg-[#E5B84B]',
    lastDark: 'bg-[#B99238]',
    frameBg: 'bg-[#17243D]',
    frameBorder: 'border-[#2B3B59]',
    frameCoord: 'text-[#B4C0D4]',
    coordLight: 'text-[#395073]',
    coordDark: 'text-[#D8E5F8]',
  },
  contrast: {
    label: 'High Contrast (colorblind-safe)',
    shortLabel: 'Contrast',
    light: 'bg-[#FFFFFF]',
    dark: 'bg-[#005AB5]',
    lastLight: 'bg-[#FFC20A]',
    lastDark: 'bg-[#DC3220]',
    frameBg: 'bg-[#000000]',
    frameBorder: 'border-[#000000]',
    frameCoord: 'text-[#FFFFFF]',
    coordLight: 'text-[#005AB5]',
    coordDark: 'text-[#FFFFFF]',
  },
};

const STORAGE_KEY = 'kingcraft_settings_v1';

export function loadAppSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return DEFAULT_SETTINGS;
    return {
      soundEnabled:
        typeof parsed.soundEnabled === 'boolean'
          ? parsed.soundEnabled
          : DEFAULT_SETTINGS.soundEnabled,
      boardTheme:
        parsed.boardTheme === 'tournament' ||
        parsed.boardTheme === 'walnut' ||
        parsed.boardTheme === 'slate' ||
        parsed.boardTheme === 'contrast'
          ? parsed.boardTheme
          : DEFAULT_SETTINGS.boardTheme,
      showCoordinates:
        typeof parsed.showCoordinates === 'boolean'
          ? parsed.showCoordinates
          : DEFAULT_SETTINGS.showCoordinates,
      showLegalMoves:
        typeof parsed.showLegalMoves === 'boolean'
          ? parsed.showLegalMoves
          : DEFAULT_SETTINGS.showLegalMoves,
      pieceAnimations:
        typeof parsed.pieceAnimations === 'boolean'
          ? parsed.pieceAnimations
          : DEFAULT_SETTINGS.pieceAnimations,
      defaultLevelId:
        typeof parsed.defaultLevelId === 'string'
          ? (parsed.defaultLevelId as LevelId)
          : DEFAULT_SETTINGS.defaultLevelId,
      defaultColor:
        parsed.defaultColor === 'w' ||
        parsed.defaultColor === 'b' ||
        parsed.defaultColor === 'random'
          ? parsed.defaultColor
          : DEFAULT_SETTINGS.defaultColor,
      timeControlId:
        typeof parsed.timeControlId === 'string' && parsed.timeControlId in TIME_CONTROLS
          ? (parsed.timeControlId as TimeControlId)
          : DEFAULT_SETTINGS.timeControlId,
      gameSeed:
        typeof parsed.gameSeed === 'number' && Number.isFinite(parsed.gameSeed)
          ? Math.max(0, Math.floor(parsed.gameSeed))
          : DEFAULT_SETTINGS.gameSeed,
      botStyle:
        typeof parsed.botStyle === 'string'
          ? (parsed.botStyle as StyleId)
          : DEFAULT_SETTINGS.botStyle,
      premoveEnabled:
        typeof parsed.premoveEnabled === 'boolean'
          ? parsed.premoveEnabled
          : DEFAULT_SETTINGS.premoveEnabled,
      keyboardEntry:
        typeof parsed.keyboardEntry === 'boolean'
          ? parsed.keyboardEntry
          : DEFAULT_SETTINGS.keyboardEntry,
      showLiveConfidencePrompt:
        typeof parsed.showLiveConfidencePrompt === 'boolean'
          ? parsed.showLiveConfidencePrompt
          : DEFAULT_SETTINGS.showLiveConfidencePrompt,
      remoteStunUrl:
        typeof parsed.remoteStunUrl === 'string'
          ? parsed.remoteStunUrl
          : DEFAULT_SETTINGS.remoteStunUrl,
      remoteTurnUrl:
        typeof parsed.remoteTurnUrl === 'string'
          ? parsed.remoteTurnUrl
          : DEFAULT_SETTINGS.remoteTurnUrl,
      remoteTurnUsername:
        typeof parsed.remoteTurnUsername === 'string'
          ? parsed.remoteTurnUsername
          : DEFAULT_SETTINGS.remoteTurnUsername,
      remoteTurnCredential:
        typeof parsed.remoteTurnCredential === 'string'
          ? parsed.remoteTurnCredential
          : DEFAULT_SETTINGS.remoteTurnCredential,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function persistAppSettings(settings: AppSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

interface SettingsContextValue {
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
  resetSettings: () => void;
}

const SettingsContext = createContext<SettingsContextValue>({
  settings: DEFAULT_SETTINGS,
  updateSettings: () => {},
  resetSettings: () => {},
});

export const SettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());

  useEffect(() => {
    persistAppSettings(settings);
  }, [settings]);

  const updateSettings = (patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  };

  const resetSettings = () => {
    setSettings(DEFAULT_SETTINGS);
  };

  return (
    <SettingsContext.Provider value={{ settings, updateSettings, resetSettings }}>
      {children}
    </SettingsContext.Provider>
  );
};

export function useAppSettings(): SettingsContextValue {
  return useContext(SettingsContext);
}
