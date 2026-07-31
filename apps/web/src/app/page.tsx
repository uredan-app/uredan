import {
  ArrowRight,
  Brain,
  CalendarDays,
  Check,
  CheckCircle2,
  Circle,
  Clock3,
  GripVertical,
  Inbox,
  MoveRight,
  Plus
} from "lucide-react";

import { Logo } from "@uredan/brand";

import { getAppUrl } from "@/lib/site-url";

const appUrl = getAppUrl();

type DemoTaskProps = {
  complete?: boolean;
  duration?: string;
  title: string;
};

function DemoTask({ complete = false, duration, title }: DemoTaskProps) {
  return (
    <div className={`demo-task${complete ? " demo-task--complete" : ""}`}>
      <GripVertical aria-hidden="true" size={14} />
      {complete ? (
        <CheckCircle2 aria-hidden="true" size={17} />
      ) : (
        <Circle aria-hidden="true" size={17} />
      )}
      <span>{title}</span>
      {duration ? <small>{duration}</small> : null}
    </div>
  );
}

function PlannerPreview() {
  return (
    <div className="planner-frame" aria-hidden="true">
      <div className="planner-toolbar">
        <div className="planner-toolbar__brand">
          <Logo appearance="day" size={22} variant="mark" />
          <span>My week</span>
        </div>
        <div className="planner-toolbar__controls">
          <span>Today</span>
          <span className="planner-avatar">A</span>
        </div>
      </div>

      <div className="planner-grid">
        <section className="day-column day-column--past">
          <div className="day-header">
            <div>
              <small>Yesterday</small>
              <strong>Mon 27</strong>
            </div>
            <span>35m</span>
          </div>
          <div className="task-stack">
            <DemoTask complete title="Send project notes" />
            <DemoTask complete title="Book dentist" />
          </div>
        </section>

        <section className="day-column day-column--today">
          <div className="day-header">
            <div>
              <small>Today</small>
              <strong>Tue 28</strong>
            </div>
            <span>2h 25m</span>
          </div>
          <div className="task-stack">
            <DemoTask duration="45m" title="Shape the launch brief" />
            <DemoTask duration="25m" title="Review homepage copy" />
            <DemoTask duration="1h" title="Deep work session" />
            <button className="demo-add" tabIndex={-1} type="button">
              <Plus aria-hidden="true" size={15} />
              Add task
            </button>
          </div>
        </section>

        <section className="day-column">
          <div className="day-header">
            <div>
              <small>Tomorrow</small>
              <strong>Wed 29</strong>
            </div>
            <span>1h 15m</span>
          </div>
          <div className="task-stack">
            <DemoTask duration="30m" title="Weekly review" />
            <DemoTask duration="45m" title="Prepare client call" />
          </div>
        </section>

        <aside className="braindump-preview">
          <div className="braindump-header">
            <div>
              <Brain aria-hidden="true" size={16} />
              <strong>Braindump</strong>
            </div>
            <Plus aria-hidden="true" size={16} />
          </div>
          <p>Safe for later, close when needed.</p>
          <div className="task-stack">
            <DemoTask title="Renew passport" />
            <DemoTask title="Research standing desk" />
            <DemoTask title="Call Maya" />
          </div>
        </aside>
      </div>
    </div>
  );
}

const features = [
  {
    icon: CalendarDays,
    title: "A week you can understand",
    description:
      "See today in context, estimate the load, and move work before the day becomes unrealistic."
  },
  {
    icon: Brain,
    title: "A home for everything else",
    description:
      "Capture loose tasks in Braindump, then pull them into the week only when they belong."
  },
  {
    icon: MoveRight,
    title: "Plans that can change",
    description:
      "Move and reorder tasks with drag and drop, keyboard controls, or clear action menus."
  },
  {
    icon: Clock3,
    title: "Gentle automatic rollover",
    description:
      "Unfinished work follows you forward without red badges, overdue shame, or lost context."
  }
] as const;

const faqs = [
  {
    question: "Do I need a card to start?",
    answer:
      "No. During alpha, access is free with no time limit. Subscription checkout will appear only after payments launch."
  },
  {
    question: "What happens when alpha ends?",
    answer:
      "Alpha access stays active until subscriptions launch. After that, you can choose a plan, and your tasks stay visible and safe if you do not subscribe."
  },
  {
    question: "What is Braindump?",
    answer:
      "Braindump is a simple unscheduled task list. It keeps ideas and obligations nearby without pretending they already belong on a particular day."
  },
  {
    question: "Can I cancel at any time?",
    answer:
      "Yes. Cancellation stops the next renewal, and you keep full access through the paid period you already purchased."
  },
  {
    question: "Does Uredan work on mobile?",
    answer:
      "Yes. Uredan is designed for desktop and mobile. On smaller screens, you focus on one day at a time and move tasks with touch-friendly controls."
  }
] as const;

export default function HomePage() {
  return (
    <main id="main-content">
      <section className="hero">
        <div className="site-shell hero__inner">
          <div className="eyebrow">
            <span className="eyebrow__mark" />A calmer plan for today
          </div>
          <h1>Make today fit. Keep everything else close.</h1>
          <p className="hero__lede">
            Uredan is a quiet daily planner for deciding what belongs now—and keeping the rest
            safely out of the way.
          </p>
          <div className="hero__actions">
            <a className="button button--primary" href={appUrl}>
              Start free during alpha
              <ArrowRight aria-hidden="true" size={17} />
            </a>
            <a className="button button--secondary" href="#how-it-works">
              See how it works
            </a>
          </div>
          <p className="hero__note">
            No card required
            <span aria-hidden="true">·</span>
            Google sign-in
            <span aria-hidden="true">·</span>
            Cancel anytime
          </p>

          <div className="hero__preview">
            <PlannerPreview />
            <p className="sr-only">
              A preview of the Uredan planner showing daily task columns beside an unscheduled
              Braindump list.
            </p>
          </div>
        </div>
      </section>

      <section className="section section--tinted" id="how-it-works">
        <div className="site-shell">
          <div className="section-heading section-heading--center">
            <p className="section-kicker">How it works</p>
            <h2>From everything to the right things.</h2>
            <p>A small planning loop that leaves more room for actually doing the work.</p>
          </div>

          <ol className="steps">
            <li>
              <span className="step-number">1</span>
              <div className="step-icon">
                <Inbox aria-hidden="true" size={21} />
              </div>
              <h3>Capture without sorting</h3>
              <p>Put every loose task into Braindump. No dates, projects, or ceremony required.</p>
            </li>
            <li>
              <span className="step-number">2</span>
              <div className="step-icon">
                <CalendarDays aria-hidden="true" size={21} />
              </div>
              <h3>Choose what belongs</h3>
              <p>Pull tasks into a day, add a rough estimate, and keep the plan within reach.</p>
            </li>
            <li>
              <span className="step-number">3</span>
              <div className="step-icon">
                <CheckCircle2 aria-hidden="true" size={21} />
              </div>
              <h3>Adjust without judgment</h3>
              <p>
                Finish, move, or roll tasks forward. Changed plans are normal, not a failure state.
              </p>
            </li>
          </ol>
        </div>
      </section>

      <section className="section" id="features">
        <div className="site-shell feature-layout">
          <div className="feature-intro">
            <p className="section-kicker">Made for daily planning</p>
            <h2>Enough structure to focus. Nothing extra to maintain.</h2>
            <p>
              Uredan keeps the working surface simple: your days, your tasks, and one trusted place
              for everything not yet scheduled.
            </p>
            <a className="text-cta" href={appUrl}>
              Try Uredan free
              <ArrowRight aria-hidden="true" size={16} />
            </a>
          </div>

          <div className="feature-grid">
            {features.map((feature) => {
              const Icon = feature.icon;

              return (
                <article className="feature-card" key={feature.title}>
                  <div className="feature-card__icon">
                    <Icon aria-hidden="true" size={20} />
                  </div>
                  <h3>{feature.title}</h3>
                  <p>{feature.description}</p>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className="section section--tinted" id="pricing">
        <div className="site-shell pricing-shell">
          <div className="section-heading section-heading--center">
            <p className="section-kicker">Simple pricing</p>
            <h2>Plan freely throughout alpha.</h2>
            <p>
              No card and no time limit until subscriptions launch. Future plan options are shown
              below.
            </p>
          </div>

          <div className="pricing-grid">
            <article className="pricing-card">
              <div>
                <p className="pricing-card__name">Weekly</p>
                <p className="price">
                  <span>€9.99</span>
                  <small>/week</small>
                </p>
                <p className="pricing-card__billing">Billed €9.99 every week</p>
              </div>
              <ul>
                <li>
                  <Check aria-hidden="true" size={17} />
                  Full planner and Braindump
                </li>
                <li>
                  <Check aria-hidden="true" size={17} />
                  Desktop and mobile access
                </li>
                <li>
                  <Check aria-hidden="true" size={17} />
                  Cancel before any renewal
                </li>
              </ul>
              <a className="button button--secondary button--full" href={appUrl}>
                Start free during alpha
              </a>
              <p className="pricing-card__footnote">No payment is available during alpha.</p>
            </article>

            <article className="pricing-card pricing-card--featured">
              <span className="pricing-badge">Best value</span>
              <div>
                <p className="pricing-card__name">Annual</p>
                <p className="price">
                  <span>€7.99</span>
                  <small>/week</small>
                </p>
                <p className="pricing-card__billing">€407.49 billed once per year</p>
              </div>
              <ul>
                <li>
                  <Check aria-hidden="true" size={17} />
                  Full planner and Braindump
                </li>
                <li>
                  <Check aria-hidden="true" size={17} />
                  Desktop and mobile access
                </li>
                <li>
                  <Check aria-hidden="true" size={17} />
                  Cancel before annual renewal
                </li>
              </ul>
              <a className="button button--primary button--full" href={appUrl}>
                Start free during alpha
              </a>
              <p className="pricing-card__footnote">No payment is available during alpha.</p>
            </article>
          </div>

          <p className="pricing-disclosure">
            Prices are shown in EUR. Any applicable taxes and the exact renewal total are shown
            before payment.
          </p>
        </div>
      </section>

      <section className="section" id="faq">
        <div className="site-shell faq-layout">
          <div className="faq-intro">
            <p className="section-kicker">FAQ</p>
            <h2>A few things worth knowing.</h2>
            <p>Uredan is intentionally straightforward. The subscription should be too.</p>
          </div>
          <div className="faq-list">
            {faqs.map((faq) => (
              <details key={faq.question}>
                <summary>{faq.question}</summary>
                <p>{faq.answer}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="final-cta">
        <div className="site-shell final-cta__inner">
          <Logo appearance="sunset" size={46} variant="mark" />
          <h2>Give today a clear shape.</h2>
          <p>Free throughout alpha. No card. Just enough structure to find your next step.</p>
          <a className="button button--primary" href={appUrl}>
            Start planning
            <ArrowRight aria-hidden="true" size={17} />
          </a>
        </div>
      </section>
    </main>
  );
}
