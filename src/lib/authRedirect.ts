export const getAuthRedirectUrl = () => {
  const origin = window.location.origin;
  if (origin.includes("localhost")) return `${origin}/auth/callback`;
  if (/(^|\.)lovable\.app$/i.test(window.location.hostname)) return `${origin}/auth/callback`;
  return "https://curemedkw.com/auth/callback";
};
