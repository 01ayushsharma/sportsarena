import { colors, razorpayCheckoutHtml, spacing, type CheckoutPageInput } from '@arena/shared';
import { Linking, Modal, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { PrimaryButton } from '@/components/ui';

/**
 * Razorpay Checkout in a full-screen WebView. HTTPS pages (Razorpay, bank 3-D Secure) load in
 * place; UPI app links open the installed app. A `paid` message only starts polling: the
 * webhook is what confirms, so a spoofed message cannot mark anything paid.
 */
export function RazorpaySheet({
  checkout,
  closeLabel,
  onResult,
}: {
  checkout: CheckoutPageInput | null;
  closeLabel: string;
  onResult: (result: 'paid' | 'dismissed' | 'failed') => void;
}) {
  return (
    <Modal
      visible={checkout !== null}
      animationType="slide"
      onRequestClose={() => onResult('dismissed')}
    >
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.bar}>
          <PrimaryButton title={closeLabel} variant="link" onPress={() => onResult('dismissed')} />
        </View>
        {checkout && (
          <WebView
            originWhitelist={['https://*', 'about:*']}
            source={{
              html: razorpayCheckoutHtml(checkout),
              baseUrl: 'https://checkout.razorpay.com',
            }}
            javaScriptEnabled
            onMessage={(event) => {
              const data = event.nativeEvent.data;
              if (data === 'paid' || data === 'dismissed' || data === 'failed') onResult(data);
            }}
            onShouldStartLoadWithRequest={(request) => {
              if (/^(https|about):/i.test(request.url)) return true;
              if (/^(upi|intent|tez|phonepe|paytmmp|gpay):/i.test(request.url)) {
                void Linking.openURL(request.url).catch(() => undefined);
              }
              return false;
            }}
          />
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  bar: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: spacing.md },
});
