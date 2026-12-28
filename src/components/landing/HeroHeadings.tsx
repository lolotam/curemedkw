export function HeroHeadings({ title, description }: { title: string; description: string }) {
  return <>
    <h1>{title}</h1>
    {description && <h2>{description}</h2>}
  </>;
}
