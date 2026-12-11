import {
  Component, OnInit, ChangeDetectionStrategy, DestroyRef, ElementRef, NgZone, QueryList, ViewChild, ViewChildren,
  afterNextRender, effect, inject, signal,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Course, TeachingChapter, TeachingClip } from 'src/app/interfaces/teaching.model';
import { COURSES } from './teaching.data';

// A chapter counts as the current one once its top has scrolled above this
// line: the site header (50px), the chapter bar, and some room to spare.
const CURRENT_LINE_PX = 170;

// Fullscreen entry points differ by browser. requestFullscreen is standard
// (desktop, and iPad since Safari 16.4), webkitRequestFullscreen is older
// Safari, and webkitEnterFullscreen is the only option on iPhone.
interface FullscreenCapable {
  requestFullscreen?: () => Promise<void>;
  webkitRequestFullscreen?: () => void;
  webkitEnterFullscreen?: () => void;
}

@Component({
    selector: 'app-teaching-course',
    templateUrl: './teaching-course.component.html',
    styleUrls: ['./teaching-course.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TeachingCourseComponent implements OnInit {
  course?: Course;
  // Clips that have been played: they swap the poster overlay for native controls.
  readonly started = new Set<string>();

  @ViewChildren('video') videos!: QueryList<ElementRef<HTMLVideoElement>>;
  @ViewChildren('chapterSection') sections!: QueryList<ElementRef<HTMLElement>>;
  @ViewChild('chips') chips?: ElementRef<HTMLElement>;

  // Index of the chapter being read, highlighted in the chapter bar.
  readonly current = signal(0);
  // The site header is 40px tall on phones, 60px when its links wrap and 42px on
  // wide screens; the chapter bar sticks just below it.
  readonly headerHeight = signal(50);
  // After a jump, the chip that was tapped stays highlighted until the
  // scrolling stops, so the highlight doesn't flicker through the chapters
  // passed on the way.
  private jumpingTo: number | null = null;

  constructor(private route: ActivatedRoute, private router: Router) {
    const zone = inject(NgZone);
    let queued = false;
    const onScroll = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; this.track(); });
    };

    let headerWatch: ResizeObserver | undefined;

    afterNextRender(() => {
      const header = document.querySelector('app-header');
      if (header) {
        const measure = () => this.headerHeight.set(Math.round(header.getBoundingClientRect().height));
        measure();
        headerWatch = new ResizeObserver(measure);
        headerWatch.observe(header);
      }
      // A link like /teaching/mat223#chapter-7 opens at that chapter.
      const id = decodeURIComponent(location.hash.slice(1));
      if (id) document.getElementById(id)?.scrollIntoView();
      this.track();
      // Outside Angular: setting the signal schedules change detection itself.
      zone.runOutsideAngular(() => window.addEventListener('scroll', onScroll, { passive: true }));
    });
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('scroll', onScroll);
      headerWatch?.disconnect();
    });

    // Keep the current chip in view when the chips scroll sideways (phones).
    effect(() => {
      const i = this.current();
      const box = this.chips?.nativeElement;
      const chip = box?.children[i] as HTMLElement | undefined;
      if (!box || !chip || box.scrollWidth <= box.clientWidth) return;
      box.scrollTo({ left: chip.offsetLeft - (box.clientWidth - chip.offsetWidth) / 2, behavior: 'smooth' });
    });
  }

  ngOnInit(): void {
    this.route.paramMap.subscribe((params) => {
      this.course = COURSES.find((c) => c.slug === params.get('slug'));
      // Unknown slug (stale link, typo) -> back to the course list.
      if (!this.course) this.router.navigate(['/teaching']);
    });
  }

  // Tap a clip: stop any other clip, go full screen, play. Both the fullscreen
  // request and play() must happen inside the tap, or iOS refuses them.
  present(video: HTMLVideoElement, clip: TeachingClip): void {
    this.started.add(clip.src);
    this.videos.forEach((ref) => {
      if (ref.nativeElement !== video) ref.nativeElement.pause();
    });
    if (video.ended) video.currentTime = 0;

    const v = video as unknown as FullscreenCapable;
    if (v.requestFullscreen) {
      v.requestFullscreen().catch(() => {});
    } else if (v.webkitRequestFullscreen) {
      v.webkitRequestFullscreen();
    } else if (v.webkitEnterFullscreen) {
      try { v.webkitEnterFullscreen(); } catch { /* metadata not loaded yet: play inline */ }
    }
    video.play().catch(() => {});
  }

  duration(seconds: number): string {
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  // 'Chapter 7: Determinants' -> '7' (the chip) and 'Determinants' (shown beside the chips).
  chapterNumber(ch: TeachingChapter, i: number): string {
    return /^Chapter (\d+)/.exec(ch.title)?.[1] ?? String(i + 1);
  }

  chapterName(ch: TeachingChapter): string {
    const colon = ch.title.indexOf(': ');
    return colon < 0 ? ch.title : ch.title.slice(colon + 2);
  }

  anchor(ch: TeachingChapter, i: number): string {
    return `chapter-${this.chapterNumber(ch, i)}`;
  }

  // The chip is a real link (so it can be copied or opened in a new tab), but
  // a plain click scrolls within the page and puts the chapter in the address bar.
  jump(event: MouseEvent, i: number): void {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    const section = this.sections.get(i)?.nativeElement;
    if (!section) return;
    this.jumpingTo = i;
    this.current.set(i);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    section.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    // The full path: with <base href="/">, a bare '#chapter-7' would mean the home page.
    history.replaceState(history.state, '', `${location.pathname}${location.search}#${section.id}`);
    const release = () => { this.jumpingTo = null; this.track(); };
    if ('onscrollend' in window) {
      window.addEventListener('scrollend', release, { once: true });
    }
    setTimeout(() => { if (this.jumpingTo === i) release(); }, 1500);  // no scrollend, or nothing to scroll
  }

  // The current chapter is the last one whose top has passed CURRENT_LINE_PX,
  // or the last chapter once the page is scrolled to the bottom.
  private track(): void {
    if (this.jumpingTo !== null) return;
    const sections = this.sections?.toArray() ?? [];
    if (!sections.length) return;
    let i = 0;
    sections.forEach((ref, k) => {
      if (ref.nativeElement.getBoundingClientRect().top <= CURRENT_LINE_PX) i = k;
    });
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) i = sections.length - 1;
    if (i !== this.current()) this.current.set(i);
  }
}
