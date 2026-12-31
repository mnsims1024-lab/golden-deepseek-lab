import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  Layers,
  Palette,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { z } from 'zod';
import { AppShell } from '@/components/layout/AppShell';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Sheet } from '@/components/ui/Sheet';
import { Switch } from '@/components/ui/Switch';
import { EmptyState } from '@/components/states/EmptyState';
import { LoadingState } from '@/components/states/LoadingState';

type StudioTheme = 'precision' | 'editorial' | 'minimal';

interface Milestone {
  id: string;
  title: string;
  summary: string;
  status: 'ready' | 'building';
}

const createItemSchema = z.object({
  title: z.string().trim().min(2, 'Give your feature a clear name (at least 2 characters).').max(64),
  summary: z.string().trim().min(4, 'Add a short description of what users accomplish.').max(180),
});

const INITIAL_MILESTONES: Milestone[] = [
  {
    id: 'm1',
    title: 'Adaptive Mobile + Desktop Shell',
    summary: 'Bottom navigation on Android phones and persistent sidebar on widescreens with safe-area padding.',
    status: 'ready',
  },
  {
    id: 'm2',
    title: 'Accessible 48px Design System',
    summary: 'High-contrast tokens, focus rings, Sheet modals, and Lucide icons locked to an 8px spacing rhythm.',
    status: 'ready',
  },
  {
    id: 'm3',
    title: 'Capacitor Android Packaging',
    summary: 'Run npm run cap:sync to wrap this exact interface into a native Android project and APK.',
    status: 'building',
  },
];

const THEME_OPTIONS: { id: StudioTheme; name: string; vibe: string }[] = [
  { id: 'precision', name: 'Dark Precision', vibe: 'Obsidian carbon + burnished gold' },
  { id: 'editorial', name: 'Editorial Craft', vibe: 'Warm alabaster + serif display' },
  { id: 'minimal', name: 'Studio Minimal', vibe: 'Crisp neutral + cobalt clarity' },
];

export function App() {
  const [activeTab, setActiveTab] = useState('overview');
  const [theme, setTheme] = useState<StudioTheme>(() => {
    const initial = document.documentElement.getAttribute('data-theme');
    return initial === 'editorial' || initial === 'minimal' || initial === 'precision' ? initial : 'precision';
  });
  const [milestones, setMilestones] = useState<Milestone[]>(INITIAL_MILESTONES);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [formError, setFormError] = useState<{ title?: string; summary?: string }>({});
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const handleAddMilestone = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = createItemSchema.safeParse({ title, summary });
    if (!parsed.success) {
      const flat = parsed.error.flatten().fieldErrors;
      setFormError({ title: flat.title?.[0], summary: flat.summary?.[0] });
      return;
    }
    setMilestones((prev) => [
      { id: crypto.randomUUID(), title: parsed.data.title, summary: parsed.data.summary, status: 'building' },
      ...prev,
    ]);
    setTitle('');
    setSummary('');
    setFormError({});
    setSheetOpen(false);
  };

  const navItems = [
    { id: 'overview', label: 'Studio', icon: <Compass className="h-5 w-5" /> },
    { id: 'screens', label: 'States', icon: <Layers className="h-5 w-5" /> },
    { id: 'theme', label: 'Design', icon: <Palette className="h-5 w-5" /> },
  ];

  return (
    <AppShell
      appName="{{APP_NAME}}"
      tagline="Golden Studio Starter · Web & Android"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      headerActions={
        <Button onClick={() => setSheetOpen(true)} leftIcon={<Plus className="h-4 w-4" />}>
          Add Feature
        </Button>
      }
    >
      {activeTab === 'overview' ? (
        <div className="space-y-6 studio-enter">
          <div className="space-y-2">
            <Badge tone="accent">
              <Sparkles className="h-3.5 w-3.5" />
              Golden Master Template Ready
            </Badge>
            <h1 className="font-display text-3xl md:text-4xl font-bold tracking-tight">
              {{APP_NAME}}
            </h1>
            <p className="text-sm md:text-base text-[var(--ink-1)] max-w-2xl leading-relaxed">
              Your flagship foundation is wired with locked design tokens, 48px mobile touch targets, accessible UI
              primitives, strict TypeScript, and Capacitor Android packaging. Ask Golden DeepSeek Lab to build your
              screens right on top of this shell.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card>
              <CardHeader>
                <Badge tone="success" className="w-fit">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  WCAG AA + 48px
                </Badge>
                <CardTitle>Locked UI System</CardTitle>
                <CardDescription>
                  Pre-styled buttons, inputs, cards, and adaptive sheets keep every screen crisp and consistent.
                </CardDescription>
              </CardHeader>
            </Card>

            <Card>
              <CardHeader>
                <Badge tone="secondary" className="w-fit">
                  <Smartphone className="h-3.5 w-3.5" />
                  Web + Android APK
                </Badge>
                <CardTitle>Universal Shell</CardTitle>
                <CardDescription>
                  Preview side-by-side in phone and desktop frames inside Golden DeepSeek Lab, then sync to Android.
                </CardDescription>
              </CardHeader>
            </Card>

            <Card>
              <CardHeader>
                <Badge tone="accent" className="w-fit">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Auto QA Gate
                </Badge>
                <CardTitle>Verified Builds</CardTitle>
                <CardDescription>
                  TypeScript strict mode, Vite build, and studio accessibility checks run before every handoff.
                </CardDescription>
              </CardHeader>
            </Card>
          </div>

          {previewLoading ? (
            <LoadingState label="Previewing loading skeleton" />
          ) : previewError ? (
            <Card>
              <CardHeader>
                <CardTitle>Could not load items</CardTitle>
                <CardDescription>
                  This demonstrates the required friendly error fallback state with a single-tap recovery action.
                </CardDescription>
              </CardHeader>
              <CardFooter>
                <Button
                  variant="secondary"
                  onClick={() => setPreviewError(false)}
                  leftIcon={<RefreshCw className="h-4 w-4" />}
                >
                  Retry Connection
                </Button>
              </CardFooter>
            </Card>
          ) : milestones.length === 0 ? (
            <EmptyState
              icon={<Sparkles className="h-7 w-7" />}
              title="No features queued yet"
              description="Add your first screen or user workflow to start assembling this product."
              actionLabel="Add Feature"
              onAction={() => setSheetOpen(true)}
            />
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <h2 className="font-display text-2xl font-semibold">Included Blueprint Pillars</h2>
                <Button variant="ghost" onClick={() => setMilestones([])}>
                  Preview Empty
                </Button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {milestones.map((item) => (
                  <Card key={item.id}>
                    <CardHeader>
                      <Badge tone={item.status === 'ready' ? 'success' : 'accent'} className="w-fit">
                        {item.status === 'ready' ? 'Ready' : 'In Build'}
                      </Badge>
                      <CardTitle>{item.title}</CardTitle>
                      <CardDescription>{item.summary}</CardDescription>
                    </CardHeader>
                  </Card>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : null}

      {activeTab === 'screens' ? (
        <div className="space-y-6 studio-enter">
          <div className="space-y-2">
            <h1 className="font-display text-3xl font-bold">Required Screen States</h1>
            <p className="text-sm text-[var(--ink-1)]">
              Toggle states here and jump back to the Studio tab to verify loading, empty, and error experiences.
            </p>
          </div>
          <div className="space-y-4 max-w-xl">
            <Switch
              checked={previewLoading}
              onChange={(val) => {
                setPreviewLoading(val);
                if (val) setPreviewError(false);
              }}
              label="Simulate Loading Skeleton"
              description="Verify layout stability while data is fetched."
            />
            <Switch
              checked={previewError}
              onChange={(val) => {
                setPreviewError(val);
                if (val) setPreviewLoading(false);
              }}
              label="Simulate Error Fallback"
              description="Confirm every error provides a calm retry action."
            />
            <Button
              variant="secondary"
              onClick={() => {
                setPreviewLoading(false);
                setPreviewError(false);
                setMilestones(INITIAL_MILESTONES);
                setActiveTab('overview');
              }}
            >
              Restore Sample Data
            </Button>
          </div>
        </div>
      ) : null}

      {activeTab === 'theme' ? (
        <div className="space-y-6 studio-enter">
          <div className="space-y-2">
            <h1 className="font-display text-3xl font-bold">Studio Design Presets</h1>
            <p className="text-sm text-[var(--ink-1)]">
              Switch between the three curated themes locked in <code>src/styles/theme.css</code>.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {THEME_OPTIONS.map((t) => {
              const selected = theme === t.id;
              return (
                <Card key={t.id} className={selected ? 'border-[var(--accent)]' : undefined}>
                  <CardHeader>
                    <Badge tone={selected ? 'accent' : 'neutral'} className="w-fit">
                      {selected ? 'Active Theme' : 'Preset'}
                    </Badge>
                    <CardTitle>{t.name}</CardTitle>
                    <CardDescription>{t.vibe}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Button
                      variant={selected ? 'primary' : 'secondary'}
                      onClick={() => setTheme(t.id)}
                      className="w-full"
                    >
                      {selected ? 'Selected' : `Apply ${t.name}`}
                    </Button>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      ) : null}

      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Add Feature to Spec"
        description="Validated with Zod. On phones this opens as a native-style bottom sheet."
      >
        <form onSubmit={handleAddMilestone} className="space-y-4">
          <Input
            label="Feature Name"
            placeholder="e.g. Offline Audio Notes"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            error={formError.title}
          />
          <Input
            label="User Outcome"
            placeholder="e.g. Record, transcribe, and search voice memos offline."
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            error={formError.summary}
          />
          <div className="flex items-center justify-end gap-4 pt-2">
            <Button variant="ghost" onClick={() => setSheetOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save Feature</Button>
          </div>
        </form>
      </Sheet>
    </AppShell>
  );
}
