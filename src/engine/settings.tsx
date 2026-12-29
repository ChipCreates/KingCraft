import React, { createContext, useContext, useEffect, useState } from 'react';
import { LevelId, StyleId } from './types';

export type BoardThemeId = 'tournament' | 'walnut' | 'slate' | 'contrast';
export type BoardViewMode = '2d' | '3d';
export type Board3dMaterial = 'wood' | 'marble' | 'emerald' | 'oak' | 'obsidian';
export type Piece3dMaterial = 'classic' | 'marble' | 'brass' | 'glass' | 'ivory';
export type Board3dPieceSet = 'staunton' | 'lowpoly' | 'artisan';
export type ColorPreference = 'w' | 'b' | 'random';

export const BOARD_3D_MATERIALS: {
  id: Board3dMaterial;
  label: string;
  lightSwatch: string;
  darkSwatch: string;
  frameSwatch: string;
}[] = [
  { id: 'wood', label: 'Walnut', lightSwatch: '#d6b687', darkSwatch: '#4a2b17', frameSwatch: '#381d0e' },
  { id: 'marble', label: 'Marble', lightSwatch: '#e6e4df', darkSwatch: '#2a2b2e', frameSwatch: '#1f2022' },
  { id: 'emerald', label: 'Emerald', lightSwatch: '#e6e4d5', darkSwatch: '#1f4d36', frameSwatch: '#152e22' },
  { id: 'oak', label: 'Oak', lightSwatch: '#e2cba5', darkSwatch: '#8b5a34', frameSwatch: '#5e3a20' },
  { id: 'obsidian', label: 'Obsidian', lightSwatch: '#6a7280', darkSwatch: '#141821', frameSwatch: '#0c1018' },
];

export const PIECE_3D_MATERIALS: {
  id: Piece3dMaterial;
  label: string;
  lightSwatch: string;
  darkSwatch: string;
}[] = [
  { id: 'classic', label: 'Boxwood', lightSwatch: '#e4cfab', darkSwatch: '#241c17' },
  { id: 'marble', label: 'Marble', lightSwatch: '#e8e6e1', darkSwatch: '#1e1f22' },
  { id: 'brass', label: 'Brass', lightSwatch: '#d4af57', darkSwatch: '#333942' },
  { id: 'glass', label: 'Glass', lightSwatch: '#cfe3f5', darkSwatch: '#2b394a' },
  { id: 'ivory', label: 'Ivory', lightSwatch: '#f2ead7', darkSwatch: '#5c261d' },
];

export const PIECE_3D_STYLES: { id: Board3dPieceSet; label: string }[] = [
  { id: 'staunton', label: 'Staunton' },
  { id: 'artisan', label: 'Artisan' },
  { id: 'lowpoly', label: 'Low-Poly' },
];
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
  boardView: BoardViewMode;
  board3dMaterial: Board3dMaterial;
  board3dPieceSet: Board3dPieceSet;
  piece3dMaterial: Piece3dMaterial;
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
  boardView: '2d',
  board3dMaterial: 'wood',
  board3dPieceSet: 'staunton',
  piece3dMaterial: 'classic',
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
      boardView:
        parsed.boardView === '3d' || parsed.boardView === '2d'
          ? parsed.boardView
          : DEFAULT_SETTINGS.boardView,
      board3dMaterial:
        parsed.board3dMaterial === 'wood' ||
        parsed.board3dMaterial === 'marble' ||
        parsed.board3dMaterial === 'emerald' ||
        parsed.board3dMaterial === 'oak' ||
        parsed.board3dMaterial === 'obsidian'
          ? parsed.board3dMaterial
          : DEFAULT_SETTINGS.board3dMaterial,
      piece3dMaterial:
        parsed.piece3dMaterial === 'classic' ||
        parsed.piece3dMaterial === 'marble' ||
        parsed.piece3dMaterial === 'brass' ||
        parsed.piece3dMaterial === 'glass' ||
        parsed.piece3dMaterial === 'ivory'
          ? parsed.piece3dMaterial
          : DEFAULT_SETTINGS.piece3dMaterial,
      board3dPieceSet:
        parsed.board3dPieceSet === 'staunton' ||
        parsed.board3dPieceSet === 'lowpoly' ||
        parsed.board3dPieceSet === 'artisan'
          ? parsed.board3dPieceSet
          : DEFAULT_SETTINGS.board3dPieceSet,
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
