import React, { useEffect, useRef, useState } from 'react';
import { GameController } from './app/GameController';
import { useGameStore } from './app/gameStore';
import { ContextInspector } from './ui/ContextInspector';
import { HudOverlay } from './ui/HudOverlay';
import { Modals } from './ui/Modals';

export const App: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [controller, setController] = useState<GameController | null>(null);
  const activeTool = useGameStore((s) => s.activeTool);
  const webglError = useGameStore((s) => s.webglError);
  const setWebglError = useGameStore((s) => s.setWebglError);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Verify WebGL 2 capability gracefully before booting Three.js
    const testCtx = canvas.getContext('webgl2');
    if (!testCtx) {
      setWebglError(
        'WebGL 2 is required to render the 3D micro-voxel diorama. Please enable hardware acceleration or use a modern desktop browser.'
      );
      return;
    }

    let ctrl: GameController | null = null;
    try {
      ctrl = new GameController(canvas);
      setController(ctrl);
      // Expose read-only debug handle for automated browser verification without polluting gameplay
      (window as unknown as { __SURVIVOORS__?: GameController }).__SURVIVOORS__ = ctrl;
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'Unable to initialize 3D WebGL renderer.');
    }

    return () => {
      ctrl?.dispose();
      setController(null);
    };
  }, [setWebglError]);

  if (webglError) {
    return (
      <main
        className="app-shell"
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}
      >
        <div className="panel modal-card" style={{ maxWidth: 440 }}>
          <h1 className="brand-wordmark" style={{ margin: '0 0 8px' }}>
            survivoors
          </h1>
          <p style={{ color: 'var(--text-secondary)', lineHeight: 1.5, margin: '0 0 16px' }}>
            {webglError}
          </p>
          <button className="icon-btn active" onClick={() => window.location.reload()}>
            Retry
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <canvas
        ref={canvasRef}
        className={`diorama-canvas tool-${activeTool}`}
        aria-label="survivoors interactive 3D diorama"
      />
      <HudOverlay controller={controller} />
      <ContextInspector controller={controller} />
      <Modals controller={controller} />
    </main>
  );
};

export default App;
