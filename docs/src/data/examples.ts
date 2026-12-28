import type { ImageMetadata } from 'astro'

import { getExampleDeployment } from '@local/shared'

// Example screenshots are vendored as LOCAL Astro assets (see `../assets/examples/`).
// This keeps the docs production build hermetic: Astro optimizes these images at
// build time via the local `sharp` service with NO network fetch. Previously these
// were remote `gitbucket.schickling.dev` URLs optimized through `image.domains`,
// which meant a single transient fetch failure hard-aborted the whole deploy.
//
// How the assets are (re)generated — all screenshots are 1000w x 700h for a
// consistent CardGrid layout:
// - The 3 in-repo web apps (todomvc-react, linearlite, todomvc-sync-cf) are
//   auto-captured by `devenv tasks run docs:screenshots` (see `../../scripts/screenshots.ts`).
// - The 3 contrib apps (todomvc-solid, todomvc-custom-elements, cf-chat) live in
//   the external `livestore-contrib` repo and are NOT runnable from here. They are
//   manually refreshed from gitbucket until a capture task exists in that repo:
//     curl -o docs/src/assets/examples/<id>.png https://gitbucket.schickling.dev/api/get/<hash>.png
import cfChatImg from '../assets/examples/cf-chat.png'
import linearliteImg from '../assets/examples/linearlite.png'
import todomvcCustomElementsImg from '../assets/examples/todomvc-custom-elements.png'
import todomvcReactImg from '../assets/examples/todomvc-react.png'
import todomvcSolidImg from '../assets/examples/todomvc-solid.png'
import todomvcSyncCfImg from '../assets/examples/todomvc-sync-cf.png'
import { DOCS_CHANNEL, getBranchName } from './data.ts'

export interface Example {
  title: string
  description: string
  adapters: ('web' | 'node' | 'expo' | 'cloudflare')[]
  syncProvider?: 'cloudflare' | 'electric' | 's2'
  technologies: string[]
  /** Local Astro asset (see `../assets/examples/`); dimensions are inferred by `<Image>`. */
  image?: ImageMetadata
  demoUrl?: string
  devDemoUrl?: string
  sourceUrl: string
  status: 'available' | 'placeholder'
}

/** Stable docs link the production demos; dev docs link the demos deployed from `main`. */
export const getExampleDemoLinks = (example: Example) => {
  const isStable = DOCS_CHANNEL === 'stable'
  const url = isStable === true ? (example.demoUrl ?? example.devDemoUrl) : (example.devDemoUrl ?? example.demoUrl)

  return {
    url,
    label: isStable === true ? 'Try Demo →' : 'Try Dev Demo →',
  }
}

const branch = getBranchName()
const contribBranch = 'main'
export const contribExamplesUrl = `https://github.com/livestorejs/livestore-contrib/tree/${contribBranch}/examples`

const webTodomvcDeployment = getExampleDeployment('web-todomvc')
const webLinearliteDeployment = getExampleDeployment('web-linearlite')
const webTodomvcSyncCfDeployment = getExampleDeployment('web-todomvc-sync-cf')

export const examples: Example[] = [
  // Web Adapter Examples
  {
    title: 'TodoMVC (React)',
    description:
      'Classic TodoMVC implementation with React, showcasing local-first data persistence and real-time synchronization.',
    adapters: ['web'],
    technologies: ['React', 'TypeScript', 'LiveStore'],
    image: todomvcReactImg,
    demoUrl: webTodomvcDeployment.endpoints.prod.url,
    devDemoUrl: webTodomvcDeployment.endpoints.dev.url,
    sourceUrl: `https://github.com/livestorejs/livestore/tree/${branch}/examples/web-todomvc`,
    status: 'available',
  },
  {
    title: 'LinearLite (React)',
    description:
      'Issue tracking application inspired by Linear, demonstrating complex data relationships and collaborative editing.',
    adapters: ['web'],
    technologies: ['React', 'TypeScript', 'LiveStore'],
    image: linearliteImg,
    demoUrl: webLinearliteDeployment.endpoints.prod.url,
    devDemoUrl: webLinearliteDeployment.endpoints.dev.url,
    sourceUrl: `https://github.com/livestorejs/livestore/tree/${branch}/examples/web-linearlite`,
    status: 'available',
  },
  {
    title: 'TodoMVC + CF Sync',
    description:
      'TodoMVC with Cloudflare Workers integration, showcasing server-side synchronization and Durable Objects.',
    adapters: ['web'],
    syncProvider: 'cloudflare',
    technologies: ['React', 'Cloudflare Workers', 'Durable Objects', 'LiveStore'],
    image: todomvcSyncCfImg,
    demoUrl: webTodomvcSyncCfDeployment.endpoints.prod.url,
    devDemoUrl: webTodomvcSyncCfDeployment.endpoints.dev.url,
    sourceUrl: `https://github.com/livestorejs/livestore/tree/${branch}/examples/web-todomvc-sync-cf`,
    status: 'available',
  },
  {
    title: 'TodoMVC (SolidJS)',
    description: "TodoMVC implementation using SolidJS, demonstrating LiveStore's framework-agnostic approach.",
    adapters: ['web'],
    technologies: ['SolidJS', 'TypeScript', 'LiveStore'],
    image: todomvcSolidImg,
    sourceUrl: `https://github.com/livestorejs/livestore-contrib/tree/${contribBranch}/examples/web-todomvc-solid`,
    status: 'available',
  },
  {
    title: 'TodoMVC (Svelte)',
    description: 'TodoMVC implementation using Svelte with LiveStore-powered reactivity via `@livestore/svelte`.',
    adapters: ['web'],
    technologies: ['Svelte', 'TypeScript', 'LiveStore'],
    sourceUrl: `https://github.com/livestorejs/livestore-contrib/tree/${contribBranch}/examples/web-todomvc-svelte`,
    status: 'available',
  },
  {
    title: 'TodoMVC (Custom Elements)',
    description:
      'Web Components implementation using TypeScript and React, demonstrating custom element patterns with LiveStore.',
    adapters: ['web'],
    technologies: ['Web Components', 'TypeScript', 'React', 'LiveStore'],
    image: todomvcCustomElementsImg,
    sourceUrl: `https://github.com/livestorejs/livestore-contrib/tree/${contribBranch}/examples/web-todomvc-custom-elements`,
    status: 'available',
  },
  {
    title: 'TodoMVC + Electric Sync',
    description: 'TodoMVC with ElectricSQL integration, demonstrating real-time sync with PostgreSQL backend.',
    adapters: ['web'],
    syncProvider: 'electric',
    technologies: ['React', 'ElectricSQL', 'PostgreSQL', 'LiveStore'],
    sourceUrl: `https://github.com/livestorejs/livestore-contrib/tree/${contribBranch}/examples/web-todomvc-sync-electric`,
    status: 'available',
  },
  {
    title: 'TodoMVC (Experimental)',
    description: 'Experimental TodoMVC implementation showcasing cutting-edge LiveStore features and patterns.',
    adapters: ['web'],
    technologies: ['React', 'TypeScript', 'LiveStore'],
    sourceUrl: `https://github.com/livestorejs/livestore-contrib/tree/${contribBranch}/examples/web-todomvc-experimental`,
    status: 'available',
  },
  {
    title: 'TodoMVC (Script)',
    description: 'Minimal TypeScript implementation demonstrating basic LiveStore integration patterns.',
    adapters: ['web'],
    technologies: ['TypeScript', 'LiveStore'],
    sourceUrl: `https://github.com/livestorejs/livestore/tree/${branch}/examples/web-todomvc-script`,
    status: 'available',
  },

  // Cloudflare Adapter Examples (including dual-adapter examples)
  {
    title: 'CF Chat',
    description:
      'Real-time chat application with Cloudflare Durable Objects, WebSocket synchronization, and bot interactions.',
    adapters: ['web', 'cloudflare'], // Uses both adapters
    syncProvider: 'cloudflare',
    technologies: ['React', 'Cloudflare Workers', 'Durable Objects', 'WebSockets', 'LiveStore'],
    image: cfChatImg,
    sourceUrl: `https://github.com/livestorejs/livestore-contrib/tree/${contribBranch}/examples/cf-chat`,
    status: 'available',
  },
  {
    title: 'Cloudflare TodoMVC',
    description:
      'Server-side TodoMVC implementation running on Cloudflare Workers, demonstrating edge computing with LiveStore.',
    adapters: ['cloudflare'],
    syncProvider: 'cloudflare',
    technologies: ['Cloudflare Workers', 'Durable Objects', 'TypeScript', 'LiveStore'],
    sourceUrl: `https://github.com/livestorejs/livestore/tree/${branch}/examples/cloudflare-todomvc`,
    status: 'available',
  },

  // Node Adapter Examples
  {
    title: 'Node Effect CLI',
    description:
      "Command-line application built with Effect, showcasing LiveStore's Node.js capabilities and server-side data management patterns.",
    adapters: ['node'],
    technologies: ['Node.js', 'Effect', 'CLI', 'TypeScript', 'LiveStore'],
    sourceUrl: `https://github.com/livestorejs/livestore-contrib/tree/${contribBranch}/examples/node-effect-cli`,
    status: 'available',
  },
  {
    title: 'Node TodoMVC + CF Sync',
    description:
      'Server-side todo application with Cloudflare sync integration, perfect for understanding backend LiveStore patterns.',
    adapters: ['node'],
    syncProvider: 'cloudflare',
    technologies: ['Node.js', 'Cloudflare', 'Server-side', 'TypeScript', 'LiveStore'],
    sourceUrl: `https://github.com/livestorejs/livestore-contrib/tree/${contribBranch}/examples/node-todomvc-sync-cf`,
    status: 'available',
  },

  // Expo Adapter Examples
  {
    title: 'Expo LinearLite',
    description:
      'Mobile issue tracker built with Expo and React Native, bringing the full Linearlite experience to iOS and Android with offline-first capabilities.',
    adapters: ['expo'],
    technologies: ['React Native', 'Expo', 'Mobile', 'TypeScript', 'LiveStore'],
    sourceUrl: `https://github.com/livestorejs/livestore-contrib/tree/${contribBranch}/examples/expo-linearlite`,
    status: 'available',
  },
  {
    title: 'Expo TodoMVC + CF Sync',
    description:
      'Mobile todo application with Cloudflare synchronization, demonstrating cross-platform data sync between web and mobile clients.',
    adapters: ['expo'],
    syncProvider: 'cloudflare',
    technologies: ['React Native', 'Expo', 'Cloudflare', 'Real-time Sync', 'LiveStore'],
    sourceUrl: `https://github.com/livestorejs/livestore-contrib/tree/${contribBranch}/examples/expo-todomvc-sync-cf`,
    status: 'available',
  },
]

// Helper functions to filter examples by adapter
export const getExamplesByAdapter = (adapter: 'web' | 'node' | 'expo' | 'cloudflare') =>
  examples.filter((example) => example.adapters.includes(adapter))

export const webExamples = getExamplesByAdapter('web')
export const nodeExamples = getExamplesByAdapter('node')
export const expoExamples = getExamplesByAdapter('expo')
export const cloudflareExamples = getExamplesByAdapter('cloudflare')
