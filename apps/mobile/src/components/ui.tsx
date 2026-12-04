import { colors, fontSize, getMessages, otherLocale, radius, spacing } from '@arena/shared';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fonts } from '@/lib/fonts';
import { useI18n } from '@/lib/locale';

export function Screen({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.topBar}>
        <LanguageToggle />
      </View>
      <KeyboardAvoidingView
        style={styles.screen}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {children}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function LanguageToggle() {
  const { locale, messages, setLocale } = useI18n();
  const target = otherLocale(locale);
  const targetName = getMessages(target).common.languageName;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${messages.common.languageSwitchLabel}: ${targetName}`}
      hitSlop={8}
      onPress={() => setLocale(target)}
      style={({ pressed }) => [styles.languageToggle, pressed && styles.buttonPressed]}
    >
      <Text style={styles.languageToggleText}>{targetName}</Text>
    </Pressable>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return (
    <Text accessibilityRole="header" style={styles.title}>
      {children}
    </Text>
  );
}

export function Logo() {
  return (
    <View style={styles.logo} accessible accessibilityLabel="Sports Arena">
      <Image source={require('../../assets/icon.png')} style={styles.logoIcon} />
      <Text style={styles.logoText}>SPORTS ARENA</Text>
    </View>
  );
}

export function Subtitle({ children }: { children: ReactNode }) {
  return <Text style={styles.subtitle}>{children}</Text>;
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.mutedForeground}
        style={styles.input}
        {...props}
      />
    </View>
  );
}

export function ErrorText({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Text accessibilityRole="alert" style={styles.error}>
      {message}
    </Text>
  );
}

export function PrimaryButton({
  title,
  onPress,
  loading = false,
  variant = 'solid',
}: {
  title: string;
  onPress: () => void;
  loading?: boolean;
  variant?: 'solid' | 'outline' | 'link';
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: loading, busy: loading }}
      disabled={loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        variant === 'outline' && styles.buttonOutline,
        variant === 'link' && styles.buttonLink,
        (pressed || loading) && styles.buttonPressed,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'solid' ? colors.ctaForeground : colors.primary} />
      ) : (
        <Text style={variant === 'solid' ? styles.buttonText : styles.buttonTextAlt}>{title}</Text>
      )}
    </Pressable>
  );
}

export function LoadingScreen() {
  return (
    <View style={styles.centered}>
      <ActivityIndicator size="large" color={colors.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  topBar: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: spacing.md },
  languageToggle: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.sm },
  languageToggleText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: fontSize.md,
    color: colors.primary,
    textDecorationLine: 'underline',
  },
  screen: { flex: 1, justifyContent: 'center', padding: spacing.lg, gap: spacing.md },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  logo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 4,
    marginBottom: spacing.md,
  },
  logoIcon: { width: 40, height: 40, borderRadius: 9 },
  logoText: {
    fontFamily: fonts.heading,
    fontSize: fontSize.lg,
    letterSpacing: 1,
    color: colors.primary,
  },
  title: { fontFamily: fonts.heading, fontSize: fontSize.xl, color: colors.foreground },
  subtitle: { fontFamily: fonts.body, fontSize: fontSize.md, color: colors.mutedForeground },
  field: { gap: spacing.xs },
  label: { fontFamily: fonts.bodyMedium, fontSize: fontSize.sm, color: colors.foreground },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 4,
    fontFamily: fonts.body,
    fontSize: fontSize.md,
    color: colors.foreground,
  },
  error: { fontFamily: fonts.body, color: colors.dangerText, fontSize: fontSize.sm },
  button: {
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.cta,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  buttonOutline: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border },
  buttonLink: { backgroundColor: 'transparent', minHeight: 40 },
  buttonPressed: { opacity: 0.7 },
  buttonText: {
    fontFamily: fonts.bodySemiBold,
    color: colors.ctaForeground,
    fontSize: fontSize.md,
  },
  buttonTextAlt: { fontFamily: fonts.bodySemiBold, color: colors.primary, fontSize: fontSize.md },
});
