import type { Metadata } from 'next';
import '@fontsource-variable/newsreader';
import '@fontsource-variable/newsreader/wght-italic.css';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/jetbrains-mono';
import './globals.css';
import { Navigation } from '@/components/navigation';
import { Footer } from '@/components/footer';

export const metadata: Metadata = {
  title: 'Helion',
  description:
    'Plan changes, inspect diffs and run tools from the Helion CLI and desktop app. Use a local model or your own cloud API key.',
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body id="top" tabIndex={-1}>
        <a href="#main" className="skip">
          Skip to content
        </a>
        <Navigation />
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <Footer />
      </body>
    </html>
  );
}
