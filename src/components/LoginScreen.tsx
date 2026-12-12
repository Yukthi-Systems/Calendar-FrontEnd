import CalendarCheck2 from 'lucide-react-native/icons/calendar-check-2';
import { Text, View } from 'react-native';
import { BRAND_NAME } from '../config/brand';
import { NO_CALENDAR_ACCESS } from '../services/auth';
import { useThemeColors } from '../hooks/useThemeColors';
import { LoginArt } from './LoginArt';
import { Button, Callout } from './ui';


export function LoginScreen({
  errorMsg,
  ssoPending,
  isLogoutParam,
  sessionEnded = false,
  onLogin,
}: {
  errorMsg: string | null;
  ssoPending: boolean;
  isLogoutParam: boolean;
  // Signed out by the hourly SSO check, not by the user.
  sessionEnded?: boolean;
  onLogin: () => void;
}) {
  const c = useThemeColors();

  return (
    <View className="flex-1 bg-bg-main px-4">
      <LoginArt />
      <View className="flex-1 items-center justify-center py-12">
        <View className="w-full max-w-[380px] rounded-2xl border border-border-main bg-bg-card px-8 pb-8 pt-9 shadow-sm">
          <View className="h-12 w-12 items-center justify-center rounded-xl bg-accent">
            <CalendarCheck2
              size={24}
              color={c.accentForeground}
              strokeWidth={2.25}
            />
          </View>

          <Text className="mt-6 text-xs font-medium uppercase tracking-wider text-text-subtle">
            {BRAND_NAME}
          </Text>
          <Text className="mt-1.5 text-2xl font-semibold text-text-heading">
            Sign in to Calendar
          </Text>
          <Text className="mt-2 text-sm leading-relaxed text-text-main">
            Use your organisation account to continue.
          </Text>

          {errorMsg === NO_CALENDAR_ACCESS && !ssoPending ? (
            <View className="mt-6">
              <Callout kind="warning" title="Couldn’t open Calendar">
                {errorMsg}
              </Callout>
            </View>
          ) : errorMsg ? (
            <View className="mt-6">
              <Callout kind="error" title="Couldn’t sign you in">
                {errorMsg}
              </Callout>
            </View>
          ) : sessionEnded && !ssoPending ? (
            <View className="mt-6">
              <Callout kind="warning" title="Your session has ended">
                You were signed out, or your session expired. Sign in again to
                continue.
              </Callout>
            </View>
          ) : isLogoutParam && !ssoPending ? (
            <View className="mt-6">
              <Callout kind="info">You’ve been signed out.</Callout>
            </View>
          ) : null}

          <Button
            variant="primary"
            size="lg"
            onPress={onLogin}
            loading={ssoPending}
            className="mt-7 w-full"
          >
            {ssoPending ? 'Waiting for sign-in…' : 'Continue with SSO'}
          </Button>

          <Text
            className="mt-4 text-center text-xs leading-relaxed text-text-subtle"
            accessibilityLiveRegion="polite"
          >
            {ssoPending
              ? 'Finish signing in in the window that opened.'
              : 'A sign-in window will open. Allow pop-ups if needed.'}
          </Text>
        </View>
      </View>

      <Text className="pb-6 text-center text-xs text-text-subtle">
        © {new Date().getFullYear()} {BRAND_NAME}
      </Text>
    </View>
  );
}
