import { useState } from 'react';
import {
  MULTIPLAYER_CONFIG,
  isValidRoomCode,
  normalizeRoomCode,
  sanitizeUsername,
} from '../game/multiplayerProtocol';
import type { ConnectionStatus } from '../game/NetworkManager';

export interface MultiplayerLobbyProps {
  initialUsername: string;
  connectionStatus: ConnectionStatus;
  errorMessage: string | null;
  sensitivity: number;
  ambientVolume: number;
  firebaseUserEmail?: string | null;
  cloudSyncStatus?: 'idle' | 'syncing' | 'synced' | 'error';
  onGoogleSignIn?: () => void;
  onGoogleSignOut?: () => void;
  onCreateRoom: (username: string) => void;
  onJoinRoom: (roomCode: string, username: string) => void;
  onSoloPractice: (username: string) => void;
  onOpenCustomizer: () => void;
  onSensitivityChange: (value: number) => void;
  onAmbientVolumeChange: (value: number) => void;
  onCycleAmbientVolume: () => void;
}

function SunlitRangeCrest() {
  return (
    <svg
      viewBox="0 0 360 92"
      className="h-auto w-[285px] sm:w-[336px]"
      role="img"
      aria-label="Sunlit Range"
    >
      <g transform="translate(8, 10)">
        <circle cx="34" cy="36" r="28" fill="#2a211a" stroke="#d87c54" strokeWidth="2.4" />
        <circle cx="34" cy="36" r="18" fill="none" stroke="#f2e6d0" strokeWidth="1.6" strokeOpacity="0.7" />
        <circle cx="34" cy="36" r="7" fill="#d87c54" />
        <line x1="2" y1="36" x2="14" y2="36" stroke="#f2e6d0" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="54" y1="36" x2="66" y2="36" stroke="#f2e6d0" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="34" y1="4" x2="34" y2="16" stroke="#f2e6d0" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="34" y1="56" x2="34" y2="68" stroke="#f2e6d0" strokeWidth="1.8" strokeLinecap="round" />
      </g>

      <text
        x="86"
        y="48"
        fill="#fbf5e8"
        stroke="#2a211a"
        strokeWidth="4"
        paintOrder="stroke fill"
        style={{
          fontFamily: '"Instrument Serif", Georgia, serif',
          fontSize: '45px',
          letterSpacing: '0.02em',
        }}
      >
        Sunlit Range
      </text>
      <line x1="88" y1="60" x2="338" y2="60" stroke="#d87c54" strokeWidth="1.6" strokeOpacity="0.85" />
      <text
        x="88"
        y="78"
        fill="#e7d9c2"
        stroke="#2a211a"
        strokeWidth="3"
        paintOrder="stroke fill"
        style={{
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: '11.2px',
          letterSpacing: '0.19em',
        }}
      >
        COURTYARD MULTIPLAYER RANGE
      </text>
    </svg>
  );
}

export function MultiplayerLobby({
  initialUsername,
  connectionStatus,
  errorMessage,
  sensitivity,
  ambientVolume,
  firebaseUserEmail,
  cloudSyncStatus = 'idle',
  onGoogleSignIn,
  onGoogleSignOut,
  onCreateRoom,
  onJoinRoom,
  onSoloPractice,
  onOpenCustomizer,
  onSensitivityChange,
  onAmbientVolumeChange,
  onCycleAmbientVolume,
}: MultiplayerLobbyProps) {
  const [username, setUsername] = useState<string>(initialUsername);
  const [joinCode, setJoinCode] = useState<string>('');
  const [localError, setLocalError] = useState<string | null>(null);

  const isBusy = connectionStatus === 'connecting';

  const handleCreate = () => {
    const check = sanitizeUsername(username);
    if (!check.valid) {
      setLocalError(check.error ?? 'Username must be 3–16 characters.');
      return;
    }
    setLocalError(null);
    setUsername(check.username);
    onCreateRoom(check.username);
  };

  const handleJoin = () => {
    const check = sanitizeUsername(username);
    if (!check.valid) {
      setLocalError(check.error ?? 'Username must be 3–16 characters.');
      return;
    }
    const normalized = normalizeRoomCode(joinCode);
    if (!isValidRoomCode(normalized)) {
      setLocalError('Enter a valid 5-character room code (e.g., X7K2P).');
      return;
    }
    setLocalError(null);
    setUsername(check.username);
    setJoinCode(normalized);
    onJoinRoom(normalized, check.username);
  };

  const handleSolo = () => {
    const check = sanitizeUsername(username);
    const cleanName = check.valid ? check.username : 'Operative';
    setLocalError(null);
    onSoloPractice(cleanName);
  };

  const displayError = localError || errorMessage;

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-5 sm:p-9">
      <div />

      <div
        data-testid="multiplayer-lobby"
        className="pointer-events-auto max-w-[420px] border-l-[3px] border-[#d87c54] bg-[#2a211a]/92 p-6 shadow-[0_20px_54px_rgba(14,10,6,0.56)]"
      >
        <SunlitRangeCrest />

        <div className="mt-4 flex flex-col gap-3.5">
          {/* 1. Operative Username Input */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label
                htmlFor="lobby-username"
                className="font-mono-num text-[10.5px] font-semibold tracking-[0.14em] text-[#d9c7ae]"
              >
                OPERATIVE CALLSIGN (3–16 CHARS)
              </label>
              <span className="font-mono-num text-[10px] text-[#a9967e]">
                {username.trim().length}/{MULTIPLAYER_CONFIG.MAX_USERNAME_LEN}
              </span>
            </div>
            <input
              id="lobby-username"
              data-testid="lobby-username-input"
              type="text"
              maxLength={MULTIPLAYER_CONFIG.MAX_USERNAME_LEN}
              value={username}
              placeholder="Enter callsign..."
              onChange={(e) => {
                setUsername(e.target.value);
                if (localError) setLocalError(null);
              }}
              className="w-full border border-[#f5e7d0]/22 bg-[#1c1510] px-3.5 py-2 text-[14px] font-medium text-[#fbf5e8] placeholder-[#8c7b67] outline-none transition-colors focus:border-[#d87c54]"
            />
          </div>

          {/* 2. Create Online Room (Primary CTA) */}
          <button
            type="button"
            data-testid="create-room-btn"
            disabled={isBusy}
            onClick={(e) => {
              e.currentTarget.blur();
              handleCreate();
            }}
            className="flex w-full cursor-pointer items-center justify-center gap-2 bg-[#d87c54] px-5 py-2.5 text-[14.5px] font-semibold tracking-[0.04em] text-[#fffaf2] shadow-[0_4px_14px_rgba(24,14,8,0.35)] transition-colors hover:bg-[#e38a62] active:bg-[#c56c46] disabled:cursor-wait disabled:opacity-60"
          >
            <span>{isBusy ? 'Connecting to Range...' : 'Create Room'}</span>
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" aria-hidden="true">
              <path d="M10 3a1 1 0 011 1v5h5a1 1 0 110 2h-5v5a1 1 0 11-2 0v-5H4a1 1 0 110-2h5V4a1 1 0 011-1z" />
            </svg>
          </button>

          {/* 3. Join Room by 5-char Alphanumeric Code */}
          <div className="flex items-stretch gap-2">
            <input
              id="lobby-room-code"
              data-testid="lobby-room-code-input"
              aria-label="Room Code"
              type="text"
              maxLength={MULTIPLAYER_CONFIG.ROOM_CODE_LENGTH}
              value={joinCode}
              placeholder="CODE (e.g. X7K2P)"
              onChange={(e) => {
                setJoinCode(normalizeRoomCode(e.target.value));
                if (localError) setLocalError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleJoin();
                }
              }}
              className="font-mono-num w-full flex-1 border border-[#f5e7d0]/22 bg-[#1c1510] px-3 py-2 text-[13.5px] font-semibold tracking-[0.14em] text-[#fbf5e8] uppercase placeholder-[#8c7b67] outline-none transition-colors focus:border-[#d87c54]"
            />
            <button
              type="button"
              data-testid="join-room-btn"
              disabled={isBusy}
              onClick={(e) => {
                e.currentTarget.blur();
                handleJoin();
              }}
              className="cursor-pointer border border-[#d87c54]/80 bg-[#3a2a1f] px-4 py-2 text-[13.5px] font-semibold tracking-[0.04em] text-[#fbf5e8] transition-colors hover:bg-[#d87c54] hover:text-[#fffaf2] disabled:opacity-60"
            >
              Join Room
            </button>
          </div>

          {/* Validation / Server Error Banner */}
          {displayError && (
            <div
              role="alert"
              data-testid="lobby-error"
              className="border-l-2 border-[#ef6351] bg-[#361c18]/90 px-3 py-1.5 text-[12px] font-medium text-[#ffb4a8]"
            >
              {displayError}
            </div>
          )}

          {/* 4. Solo Practice & Character Customizer Row */}
          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <button
              type="button"
              data-start="true"
              data-testid="solo-practice-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                handleSolo();
              }}
              className="flex cursor-pointer items-center justify-center gap-1.5 border border-[#f5e7d0]/22 bg-[#352a21] px-3 py-2 text-[13px] font-medium text-[#f5ead7] transition-colors hover:border-[#d87c54] hover:text-[#fffaf2]"
            >
              <span>Click to Play (Solo)</span>
            </button>

            <button
              type="button"
              data-testid="title-customize-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenCustomizer();
              }}
              className="flex cursor-pointer items-center justify-center gap-1.5 border border-[#f5e7d0]/22 bg-[#352a21] px-3 py-2 text-[13px] font-medium text-[#f5ead7] transition-colors hover:border-[#d87c54] hover:text-[#fffaf2]"
            >
              <span>Customize</span>
              <kbd className="font-mono-num bg-[#201914] px-1.5 py-0.5 text-[10px] text-[#e8b48c]">
                T
              </kbd>
            </button>
          </div>

          {/* 5. Firebase Cloud Profile Sync Bar */}
          {onGoogleSignIn && (
            <div
              data-testid="firebase-cloud-bar"
              className="flex items-center justify-between border border-[#f5e7d0]/16 bg-[#1c1510]/85 px-3 py-2 text-[11.5px]"
            >
              {firebaseUserEmail ? (
                <>
                  <div className="flex min-w-0 flex-col">
                    <span className="font-mono-num truncate text-[10px] tracking-[0.08em] text-[#8db580]">
                      {cloudSyncStatus === 'syncing'
                        ? 'FIREBASE CLOUD · SYNCING...'
                        : 'FIREBASE CLOUD · SYNCED'}
                    </span>
                    <span className="truncate text-[11.5px] font-medium text-[#fbf5e8]">
                      {firebaseUserEmail}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="firebase-signout-btn"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onGoogleSignOut?.();
                    }}
                    className="ml-2 shrink-0 cursor-pointer border border-[#f5e7d0]/22 bg-[#352a21] px-2.5 py-1 text-[11px] font-medium text-[#e7d8c1] transition-colors hover:border-[#d87c54] hover:text-[#fffaf2]"
                  >
                    Sign Out
                  </button>
                </>
              ) : (
                <>
                  <span className="font-mono-num text-[10.5px] tracking-[0.06em] text-[#d9c7ae]">
                    CLOUD LOADOUT BACKUP
                  </span>
                  <button
                    type="button"
                    data-testid="firebase-signin-btn"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onGoogleSignIn();
                    }}
                    className="cursor-pointer border border-[#d87c54]/75 bg-[#3a2a1f] px-2.5 py-1 text-[11px] font-semibold tracking-[0.04em] text-[#fbf5e8] transition-colors hover:bg-[#d87c54] hover:text-[#fffaf2]"
                  >
                    Google Sign-In
                  </button>
                </>
              )}
            </div>
          )}

          {/* 6. Mouse Sensitivity & Environmental Volume Sliders */}
          <div className="flex flex-col gap-2.5 border-t border-[#f5e7d0]/14 pt-3">
            <div>
              <div className="mb-1 flex items-center justify-between text-[11.5px]">
                <label
                  htmlFor="title-sensitivity"
                  className="font-medium tracking-[0.04em] text-[#e7d8c1]"
                >
                  Mouse Sensitivity
                </label>
                <span className="font-mono-num text-[11.5px] font-semibold text-[#f2b591]">
                  {sensitivity.toFixed(2)}x
                </span>
              </div>
              <input
                id="title-sensitivity"
                type="range"
                min={0.2}
                max={2.5}
                step={0.05}
                value={sensitivity}
                onChange={(e) => onSensitivityChange(parseFloat(e.target.value))}
                className="range-slider"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-[11.5px]">
                <label
                  htmlFor="title-ambient-volume"
                  className="font-medium tracking-[0.04em] text-[#e7d8c1]"
                >
                  Environmental Volume
                </label>
                <button
                  type="button"
                  data-testid="title-ambient-toggle"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onCycleAmbientVolume();
                  }}
                  className="font-mono-num cursor-pointer text-[11.5px] font-semibold text-[#f2b591] hover:text-[#fffaf2]"
                >
                  {ambientVolume <= 0 ? 'OFF' : `${Math.round(ambientVolume * 100)}%`}
                </button>
              </div>
              <input
                id="title-ambient-volume"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={ambientVolume}
                onChange={(e) => onAmbientVolumeChange(parseFloat(e.target.value))}
                className="range-slider"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="text-center">
        <p className="font-mono-num inline-block bg-[#2a211a]/82 px-4 py-1.5 text-[11.5px] tracking-[0.08em] text-[#fbf5e8]">
          WASD Move · LMB Fire · RMB Aim · R Reload · E Interact / Refill · T Customize · Tab / Esc Room Menu
        </p>
      </div>
    </div>
  );
}
