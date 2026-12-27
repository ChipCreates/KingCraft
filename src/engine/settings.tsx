import React, { createContext, useContext, useEffect, useState } from 'react';
import { LevelId } from './opponent';

export type BoardThemeId = 'tournament' | 'walnut' | 'slate';
export type ColorPreference = 'w' | 'b' | 'random';

export interface AppSettings {
  soundEnabled: boolean;
  boardTheme: BoardThemeId;
  showCoordinates: boolean;
  showLegalMoves: boolean;
  defaultLevelId: LevelId;
  defaultColor: ColorPreference;
  gameSeed: number;
  showLiveConfidencePrompt: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  soundEnabled: true,
  boardTheme: 'tournament',
  showCoordinates: true,
  showLegalMoves: true,
  defaultLevelId: 'casual',
  defaultColor: 'w',
  gameSeed: 2026,
  showLiveConfidencePrompt: true,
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
        parsed.boardTheme === 'slate'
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
      gameSeed:
        typeof parsed.gameSeed === 'number' && Number.isFinite(parsed.gameSeed)
          ? Math.max(0, Math.floor(parsed.gameSeed))
          : DEFAULT_SETTINGS.gameSeed,
      showLiveConfidencePrompt:
        typeof parsed.showLiveConfidencePrompt === 'boolean'
          ? parsed.showLiveConfidencePrompt
          : DEFAULT_SETTINGS.showLiveConfidencePrompt,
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
