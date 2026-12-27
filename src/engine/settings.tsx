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
    light: string;
    dark: string;
    lastLight: string;
    lastDark: string;
    coordLight: string;
    coordDark: string;
  }
> = {
  tournament: {
    label: 'Tournament Green',
    light: 'bg-[#EFECE4]',
    dark: 'bg-[#7A9478]',
    lastLight: 'bg-[#E7DF9F]',
    lastDark: 'bg-[#B2B85E]',
    coordLight: 'text-[#5C725A]',
    coordDark: 'text-[#EFECE4]',
  },
  walnut: {
    label: 'Classic Walnut',
    light: 'bg-[#F0D9B5]',
    dark: 'bg-[#B58863]',
    lastLight: 'bg-[#F3E58B]',
    lastDark: 'bg-[#C9B34F]',
    coordLight: 'text-[#8C623E]',
    coordDark: 'text-[#F0D9B5]',
  },
  slate: {
    label: 'Studio Slate',
    light: 'bg-[#E8EDF2]',
    dark: 'bg-[#7C8EA3]',
    lastLight: 'bg-[#DDE8A8]',
    lastDark: 'bg-[#9DB06B]',
    coordLight: 'text-[#52657A]',
    coordDark: 'text-[#E8EDF2]',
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
