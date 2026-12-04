<script lang="ts">
// Generated from assets/brand by bun scripts/generate-brand.ts.
import './mascot-motion.css';
import type { AgentMotion } from '../agent-activity.js';
let { state = 'idle', size = 40 }: { state?: AgentMotion; size?: number } = $props();
const id = $props.id();
</script>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="122 115 780 780" fill="none" width={size} height={size} class="mascot-motion shrink-0" data-state={state === 'waiting' ? 'thinking' : state} data-size={size <= 32 ? 'small' : undefined} data-detail={size >= 40} data-play={state === 'done' ? '' : undefined} style={`--size:${size}px`} aria-hidden="true"><defs>
    <linearGradient id={id + '-seed'} x1="330" y1="427" x2="722" y2="777" gradientUnits="userSpaceOnUse">
      <stop stop-color="#5b7bea"/><stop offset=".48" stop-color="#9564e8"/><stop offset="1" stop-color="#f24aeb"/>
    </linearGradient>
    <linearGradient id={id + '-tip'} x1="398" y1="759" x2="578" y2="850" gradientUnits="userSpaceOnUse">
      <stop stop-color="#713cc5"/><stop offset="1" stop-color="#a641d6"/>
    </linearGradient>
    <linearGradient id={id + '-highlight'} x1="340" y1="440" x2="658" y2="747" gradientUnits="userSpaceOnUse">
      <stop offset=".12" stop-color="#5b7bef"/><stop offset=".5" stop-color="#9472ed"/><stop offset="1" stop-color="#ea6cf3"/>
    </linearGradient>
    <linearGradient id={id + '-leaf'} x1="384" y1="212" x2="529" y2="376" gradientUnits="userSpaceOnUse">
      <stop stop-color="#ffa447"/><stop offset="1" stop-color="#fba04a"/>
    </linearGradient>
  </defs><g class="mascot-pose"><g class="mascot-leaf"><path fill={'url(#' + id + '-leaf)'} d="M492 382C438 383 400 363 383 329C364 292 381 252 397 224C407 206 418 189 427 178C431 173 433 174 435 183C445 222 475 232 501 255C527 278 535 303 536 329C549 307 564 286 578 278C585 272 592 277 600 285C607 292 612 299 609 304C607 310 589 315 574 329C555 345 545 362 538 382Z"/><path fill="#f9893f" d="M444 206C461 228 483 237 501 255C527 278 535 303 536 329C549 307 564 286 578 278C585 272 592 277 600 285C607 292 612 299 609 304C607 310 589 315 574 329C555 345 545 362 538 382L509 381C492 349 474 327 457 299C436 266 428 243 444 206Z"/></g><g class="mascot-body"><path fill={'url(#' + id + '-tip)'} d="M342 746C377 770 423 775 451 797C465 807 473 820 483 834C491 845 501 850 512 850C524 850 534 843 542 831C557 807 576 792 606 780L672 752Z"/><path fill={'url(#' + id + '-seed)'} d="M512 380C626 380 725 455 748 562C760 618 751 674 724 712C690 760 625 782 554 786C483 790 399 782 349 754C297 725 271 674 271 610C269 542 299 481 350 437C394 399 453 379 512 380Z"/><path fill={'url(#' + id + '-highlight)'} d="M512 380C540 380 569 385 591 394C661 438 705 503 707 574C710 636 683 688 633 721C565 766 456 783 371 762C363 760 355 757 349 754C297 725 271 674 271 610C269 542 299 481 350 437C394 399 453 379 512 380Z"/><g class="mascot-eyes-gaze"><g class="mascot-eye mascot-eye-left"><path fill="#26245f" d="M453 592C453 609 439 624 422 624C404 624 391 610 391 592C391 575 405 561 422 561C439 561 453 575 453 592Z"/></g><g class="mascot-eye mascot-eye-right"><path fill="#26245f" d="M633 592C633 610 619 624 602 624C584 624 571 610 571 592C571 575 585 561 602 561C619 561 633 575 633 592Z"/></g></g><g class="mascot-mouth"><path fill="#26245f" d="M485 626C503 629 520 629 538 626C546 624 551 630 548 639C543 655 530 665 512 665C494 665 481 655 476 640C473 632 477 625 485 626Z"/></g></g></g>{#if state === 'working'}<g class="mascot-pencil"><path fill="#fba04a" d="M169 687L249 554Q259 540 275 550L289 560Q300 569 290 585L210 718L165 739Z"/><g class="mascot-pencil-detail"><path fill="#713cc5" d="M169 687L210 718L165 739Z"/><path fill="#26245f" d="M165 739L181 731L167 719Z"/></g></g><g class="mascot-marks"><path fill="#9571df" d="M166 751H289V769H166ZM166 785H257V803H166Z"/></g><g class="mascot-spark-left"><path fill="#fba04a" d="M260 305L275 350L320 365L275 380L260 425L245 380L200 365L245 350Z"/></g><g class="mascot-spark-right"><path fill="#fba04a" d="M742 262L754 298L790 310L754 322L742 358L730 322L694 310L730 298Z"/></g>{/if}</svg>
