import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { FeedbackSeverity, FeedbackSnackbar } from '../components/FeedbackSnackbar';

interface FeedbackState {
  message: string;
  severity: FeedbackSeverity;
}

interface FeedbackContextValue {
  feedbackMessage: string;
  feedbackSeverity: FeedbackSeverity;
  showFeedback: (message: string, severity?: FeedbackSeverity) => void;
  showSuccess: (message: string) => void;
  showError: (message: string) => void;
  showWarning: (message: string) => void;
  showInfo: (message: string) => void;
  closeFeedback: () => void;
}

const FeedbackContext = createContext<FeedbackContextValue | null>(null);

export function FeedbackProvider({ children }: { children: React.ReactNode }) {
  const [feedback, setFeedback] = useState<FeedbackState>({ message: '', severity: 'success' });

  const showFeedback = useCallback((message: string, severity: FeedbackSeverity = 'success') => {
    setFeedback({ message, severity });
  }, []);

  const showSuccess = useCallback((message: string) => showFeedback(message, 'success'), [showFeedback]);
  const showError = useCallback((message: string) => showFeedback(message, 'error'), [showFeedback]);
  const showWarning = useCallback((message: string) => showFeedback(message, 'warning'), [showFeedback]);
  const showInfo = useCallback((message: string) => showFeedback(message, 'info'), [showFeedback]);

  const closeFeedback = useCallback(() => {
    setFeedback((current) => ({ ...current, message: '' }));
  }, []);

  const value = useMemo<FeedbackContextValue>(
    () => ({
      feedbackMessage: feedback.message,
      feedbackSeverity: feedback.severity,
      showFeedback,
      showSuccess,
      showError,
      showWarning,
      showInfo,
      closeFeedback,
    }),
    [
      closeFeedback,
      feedback.message,
      feedback.severity,
      showError,
      showFeedback,
      showInfo,
      showSuccess,
      showWarning,
    ],
  );

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <FeedbackSnackbar
        message={feedback.message}
        severity={feedback.severity}
        onClose={closeFeedback}
      />
    </FeedbackContext.Provider>
  );
}

export function useFeedbackContext() {
  const context = useContext(FeedbackContext);
  if (!context) {
    throw new Error('useFeedback debe usarse dentro de FeedbackProvider.');
  }
  return context;
}
