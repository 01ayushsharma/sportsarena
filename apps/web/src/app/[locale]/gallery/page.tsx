import type { Metadata } from 'next';
import Image from 'next/image';
import { SiteHeader } from '@/components/site-header';
import { GALLERY } from '@/content/gallery';
import { getI18n } from '@/lib/i18n';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.gallery.metaTitle };
}

export default async function GalleryPage() {
  const { locale, messages } = await getI18n();
  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader locale={locale} messages={messages} />
      <main className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-8">
        <h1 className="text-3xl">{messages.gallery.title}</h1>
        {GALLERY.length === 0 ? (
          <p className="text-muted-foreground">{messages.gallery.empty}</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {GALLERY.map((photo) => (
              <li key={photo.src}>
                <Image
                  src={photo.src}
                  width={photo.width}
                  height={photo.height}
                  alt={locale === 'hi' ? photo.altHi : photo.altEn}
                  sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                  className="h-auto w-full rounded-lg object-cover"
                />
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
