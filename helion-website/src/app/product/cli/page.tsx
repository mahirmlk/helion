import { CLISection } from '@/components/sections/cli';
import { Atlas } from '@/components/atlas';
import { DesktopSection } from '@/components/sections/desktop';
import { ArchitectureSection } from '@/components/sections/architecture';
import { DocsSection } from '@/components/sections/docs';
import { CTASection } from '@/components/sections/cta';
import { getDownloads } from '@/lib/downloads';

export default async function ProductPage() {
  return (
    <>
      <Atlas>
        <CLISection detail />
        <DesktopSection />
      </Atlas>
      <ArchitectureSection product="CLI" />
      <DocsSection />
      <CTASection initial="CLI" downloads={await getDownloads()} />
    </>
  );
}
