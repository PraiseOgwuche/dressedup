import { BodyShape } from './body';
import { Look } from './figure';
import { MotionMode } from './motion';
import { ItemInput } from './spec';
import { Stage } from './stage';

/** Messages the app sends in. Mirrors `AvatarCommand` in the app. */
type Command =
  | { type: 'avatar'; look?: Partial<Look>; shape?: Partial<BodyShape> }
  | { type: 'background'; color: string }
  | { type: 'outfit'; items: ItemInput[] }
  | { type: 'motion'; mode: MotionMode }
  | { type: 'turn'; speed: number }
  | { type: 'pause'; paused: boolean }
  | { type: 'snapshot'; id: string }
  // Touches are handled by the app, so a vertical swipe can still scroll its page.
  | { type: 'drag'; dx: number; dy: number }
  | { type: 'pinch'; by: number }
  | { type: 'release' }
  | { type: 'zoom'; at: number };

type Host = { ReactNativeWebView?: { postMessage: (m: string) => void } };
const post = (m: unknown) => (window as unknown as Host).ReactNativeWebView?.postMessage(JSON.stringify(m));

window.addEventListener('error', (e) => post({ type: 'error', message: String(e.message) }));
window.addEventListener('unhandledrejection', (e) => post({ type: 'error', message: String(e.reason) }));

const canvas = document.getElementById('stage') as HTMLCanvasElement;
canvas.addEventListener('webglcontextlost', () => post({ type: 'lost' }));

const stage = new Stage(canvas);
// Commands run one at a time, so a body change never races an outfit change.
let queue: Promise<unknown> = Promise.resolve();

async function handle(c: Command): Promise<void> {
  switch (c.type) {
    case 'avatar':
      if (c.look) await stage.setLook(c.look);
      if (c.shape) await stage.setShape(c.shape);
      break;
    case 'background':
      stage.setBackground(c.color);
      break;
    case 'outfit':
      await stage.dress(c.items);
      post({ type: 'dressed', ids: c.items.map((i) => i.id) });
      break;
    case 'motion':
      stage.motion.mode = c.mode;
      break;
    case 'turn':
      stage.autoTurn = c.speed;
      break;
    case 'pause':
      stage.paused = c.paused;
      break;
    case 'snapshot':
      post({ type: 'snapshot', id: c.id, image: stage.snapshot() });
      break;
  }
}

/** Finger movements skip the queue: they must not wait for clothes to be sewn. */
function gesture(c: Command): boolean {
  if (c.type === 'drag') stage.drag(c.dx, c.dy);
  else if (c.type === 'pinch') stage.pinch(c.by);
  else if (c.type === 'release') stage.release();
  else if (c.type === 'zoom') stage.toggleZoom(c.at);
  else return false;
  return true;
}

const api = {
  receive(c: Command) {
    if (gesture(c)) return queue;
    queue = queue.then(() => handle(c)).catch((e) => post({ type: 'error', message: String(e) }));
    return queue;
  },
};
Object.assign(window, { avatar: stage, avatarHost: api });
stage.start();
post({ type: 'ready' });
