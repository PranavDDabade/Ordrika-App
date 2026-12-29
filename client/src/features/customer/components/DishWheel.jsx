import { useEffect, useRef } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';
import MenuImage from '../../../shared/components/MenuImage.jsx';
import { useT } from '../../../i18n/I18nProvider.jsx';
import { EASE_OUT } from './motion.js';

const DEGREES_PER_DISH = 24;
const NEXT_DISH_AT = 0.84; // how far the next plate sits, in plate widths
const RADIUS = NEXT_DISH_AT / Math.sin((DEGREES_PER_DISH * Math.PI) / 180);
const DISHES_EACH_SIDE = 4;
const DISHES_FOR_LOOP = 5; // with fewer, the same plate would show on both sides
const ROLL_PER_DISH = 120;
const TILT_PER_DISH = 32;
// Loose enough to swing a little past the middle and settle back
const GLIDE = { type: 'spring', stiffness: 52, damping: 10.5 };

const modulo = (value, count) => ((value % count) + count) % count;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** Places from the centre: 0 is the open dish, -1 the one to its left. */
function distanceFrom(centre, index, count, loops) {
  if (!loops) return index - centre;
  return modulo(index - centre + count / 2, count) - count / 2;
}

function Plate({ dish, index, count, loops, position, isOpen, onOpen }) {
  const t = useT();
  const distance = useTransform(position, (centre) => distanceFrom(centre, index, count, loops));
  const angle = (d) => (d * DEGREES_PER_DISH * Math.PI) / 180;
  const x = useTransform(distance, (d) => `${Math.sin(angle(d)) * RADIUS * 100}%`);
  const y = useTransform(distance, (d) => `${(1 - Math.cos(angle(d))) * RADIUS * 100}%`);
  const away = useTransform(distance, (d) => Math.abs(d));
  const scale = useTransform(away, [0, 1, 2, 2.5], [1, 0.42, 0.28, 0.18]);
  const opacity = useTransform(away, [0, 1, 2, 2.5], [1, 1, 0.5, 0]);
  const zIndex = useTransform(away, (d) => 10 - Math.round(d));
  // The food rolls with the plate; the shadow stays underneath
  const rotate = useTransform(distance, (d) => d * ROLL_PER_DISH);
  // Side plates turn towards the middle, which gives the row its depth
  const rotateY = useTransform(distance, (d) => clamp(d, -1.5, 1.5) * -TILT_PER_DISH);

  // One element for every place on the wheel, so a plate is never redrawn while it moves
  return (
    <motion.button
      type="button"
      style={{ x, y, scale, opacity, zIndex, rotateY, transformPerspective: 900 }}
      onClick={() => !isOpen && onOpen(Math.round(distance.get()))}
      tabIndex={isOpen ? -1 : 0}
      aria-current={isOpen ? 'true' : undefined}
      aria-label={isOpen ? dish.name : t('food.viewAria', { name: dish.name })}
      className="absolute inset-0 p-[9%] rounded-full bg-surface shadow-plate will-change-transform cursor-[inherit] focus:outline-none focus-visible:ring-4 focus-visible:ring-primary"
    >
      <span aria-hidden="true" className="absolute inset-[6%] rounded-full ring-1 ring-border" />
      <motion.span style={{ rotate }} className="relative block w-full h-full">
        <MenuImage
          eager
          draggable={false}
          src={dish.image}
          alt=""
          className={`pointer-events-none w-full h-full rounded-full object-cover ${
            dish.availability === 'Available' ? '' : 'grayscale'
          }`}
        />
      </motion.span>
    </motion.button>
  );
}

/**
 * The menu's dishes on a turning wheel, with the open dish in the middle.
 * Drag, swipe, scroll sideways, use the arrow keys or tap a plate to move along.
 */
export default function DishWheel({ dishes, openIndex, onOpenDish }) {
  const t = useT();
  const reduceMotion = useReducedMotion();
  const count = dishes.length;
  const loops = count >= DISHES_FOR_LOOP;

  const areaRef = useRef(null);
  const plateRef = useRef(null);
  // The position keeps counting past the last dish, so the wheel never has to spin back
  const position = useMotionValue(openIndex);
  const targetRef = useRef(openIndex);
  const glideRef = useRef(null);
  const dragStartRef = useRef(null); // null while nothing is being dragged
  const pressedAtRef = useRef(0);

  const glideTo = (target, velocity = 0) => {
    targetRef.current = target;
    glideRef.current?.stop();
    if (reduceMotion) position.set(target);
    else glideRef.current = animate(position, target, { ...GLIDE, velocity });
  };

  const goTo = (wanted, velocity) => {
    const target = loops ? wanted : clamp(wanted, 0, count - 1);
    const index = modulo(target, count);
    const direction = Math.sign(target - targetRef.current);
    glideTo(target, velocity);
    if (index !== openIndex) onOpenDish(dishes[index], direction);
  };
  const goToRef = useRef(goTo);
  goToRef.current = goTo;

  // Follow the page when the dish changes from outside, such as the back button
  useEffect(() => {
    const current = targetRef.current;
    if (modulo(current, count) === openIndex) return;
    glideTo(current + Math.round(distanceFrom(current, openIndex, count, loops)));
  }, [openIndex, count, loops]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => glideRef.current?.stop(), []);

  // Sideways scrolling on a trackpad: one dish per push. It needs a listener that may
  // stop the browser from going back a page.
  useEffect(() => {
    const area = areaRef.current;
    let pushed = 0;
    let lastEvent = 0;
    let waitUntil = 0;
    const onWheel = (event) => {
      const sideways = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
      if (Math.abs(sideways) <= Math.abs(event.shiftKey ? 0 : event.deltaY)) return;
      event.preventDefault();
      const now = event.timeStamp;
      if (now - lastEvent > 200) pushed = 0;
      lastEvent = now;
      if (now < waitUntil) return;
      pushed += sideways;
      if (Math.abs(pushed) < 40) return;
      waitUntil = now + 450;
      goToRef.current(targetRef.current + Math.sign(pushed));
      pushed = 0;
    };
    area.addEventListener('wheel', onWheel, { passive: false });
    return () => area.removeEventListener('wheel', onWheel);
  }, []);

  const step = () => (plateRef.current?.offsetWidth || 280) * NEXT_DISH_AT;

  const handlePan = (_event, info) => {
    // Not in onPanStart: framer-motion calls that after the first onPan
    if (dragStartRef.current === null) {
      glideRef.current?.stop();
      dragStartRef.current = position.get();
    }
    let next = dragStartRef.current - info.offset.x / step();
    if (!loops) {
      // Past the first or last dish the wheel gives a little, then holds
      const held = clamp(next, 0, count - 1);
      next = held + clamp((next - held) * 0.3, -0.3, 0.3);
    }
    position.set(clamp(next, dragStartRef.current - 2, dragStartRef.current + 2));
  };

  const handlePanEnd = (_event, info) => {
    dragStartRef.current = null;
    const from = targetRef.current;
    const velocity = -info.velocity.x / step();
    const landing = position.get() + velocity * 0.2;
    let target = Math.round(landing);
    if (target === from && Math.abs(landing - from) > 0.2) target += Math.sign(landing - from);
    // A flick moves one dish; only a long drag moves two
    const reach = Math.abs(position.get() - from) > 1.2 ? 2 : 1;
    goTo(clamp(target, from - reach, from + reach), clamp(velocity, -6, 6));
  };

  const handleKeyDown = (event) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!move) return;
    event.preventDefault();
    goTo(targetRef.current + move);
  };

  return (
    <motion.div
      ref={areaRef}
      role="group"
      aria-label={t('food.browseAria')}
      tabIndex={count > 1 ? 0 : -1}
      onKeyDown={handleKeyDown}
      onPointerDownCapture={(event) => {
        pressedAtRef.current = event.clientX;
      }}
      onClickCapture={(event) => {
        // Letting go after a drag must not also open the plate under the finger
        const moved = Math.abs(event.clientX - pressedAtRef.current);
        if (event.detail !== 0 && moved > 6) event.stopPropagation();
      }}
      onPan={count > 1 ? handlePan : undefined}
      onPanEnd={count > 1 ? handlePanEnd : undefined}
      style={{ touchAction: 'pan-y' }}
      className={`relative w-full pt-4 pb-6 flex justify-center overflow-x-clip select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
        count > 1 ? 'cursor-grab active:cursor-grabbing' : ''
      }`}
    >
      <motion.div
        ref={plateRef}
        initial={{ scale: 0.86, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.6, ease: EASE_OUT }}
        className="relative w-[70%] max-w-[300px] aspect-square"
      >
        {dishes.map(
          (dish, index) =>
            Math.abs(distanceFrom(openIndex, index, count, loops)) <= DISHES_EACH_SIDE && (
              <Plate
                key={dish.id}
                dish={dish}
                index={index}
                count={count}
                loops={loops}
                position={position}
                isOpen={index === openIndex}
                onOpen={(places) => goTo(targetRef.current + places)}
              />
            )
        )}
      </motion.div>
    </motion.div>
  );
}
