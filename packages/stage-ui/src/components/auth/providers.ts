/** The sign-in services that the auth server offers. */
export type OAuthProvider = 'google' | 'github' | 'steam'

export interface SignInProviderDefinition {
  id: OAuthProvider
  name: string
  icon: string
}

export const defaultSignInProviders = [
  {
    id: 'google',
    name: 'Google',
    icon: 'i-simple-icons-google',
  },
  {
    id: 'github',
    name: 'GitHub',
    icon: 'i-simple-icons-github',
  },
  {
    id: 'steam',
    name: 'Steam',
    icon: 'i-simple-icons-steam',
  },
] satisfies SignInProviderDefinition[]
