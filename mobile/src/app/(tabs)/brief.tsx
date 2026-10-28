import { ScrollView, StyleSheet, Text } from "react-native";
import { BriefItem } from "../../components/brief-item";
import { BriefSection } from "../../components/brief-section";
import { Notice } from "../../components/notice";
import { PrimaryButton } from "../../components/primary-button";
import { briefDayLabel, meetingTimeLabel } from "../../lib/brief-format";
import { errorMessage } from "../../lib/errors";
import { trpc } from "../../lib/trpc";
import { spacing } from "../../theme/tokens";
import { useTheme } from "../../theme/use-theme";

// Like the web page: nothing is read until the user asks for the brief.
export default function BriefScreen() {
  const theme = useTheme();
  const brief = trpc.assistant.getBrief.useQuery(undefined, {
    enabled: false,
    retry: false,
  });
  const data = brief.data;
  const reviewMail =
    data?.mail.items.filter((mail) => mail.verdict !== "can_wait") ?? [];
  const canWaitMail =
    data?.mail.items.filter((mail) => mail.verdict === "can_wait") ?? [];

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      style={{ backgroundColor: theme.background }}
    >
      <Text style={[styles.body, { color: theme.mutedForeground }]}>
        Today&apos;s meetings and the mail that may need a reply, read live from
        your connected Gmail and Calendar.
      </Text>
      <PrimaryButton
        label={data ? "Refresh brief" : "Generate brief"}
        loading={brief.isFetching}
        onPress={() => void brief.refetch()}
      />
      {brief.error ? (
        <Notice message={errorMessage(brief.error)} tone="error" />
      ) : null}
      {data ? (
        <>
          <Text style={[styles.day, { color: theme.foreground }]}>
            {briefDayLabel(data.windowStart, data.timezone)}
          </Text>
          <BriefSection
            title="Meetings"
            status={data.meetings.status}
            notice={data.meetings.notice}
            empty="No meetings today."
            count={data.meetings.items.length}
          >
            {data.meetings.items.map((meeting) => (
              <BriefItem
                key={meeting.id}
                title={meeting.title}
                detail={meetingTimeLabel(meeting, data.timezone)}
                url={meeting.url}
              />
            ))}
          </BriefSection>
          <BriefSection
            title={data.mail.sorting.model ? "Needs you" : "Mail to review"}
            status={data.mail.status}
            notice={data.mail.sorting.notice ?? data.mail.notice}
            empty="Nothing in the sample needs a look."
            count={reviewMail.length}
          >
            {reviewMail.map((mail) => (
              <BriefItem
                key={mail.id}
                title={mail.subject}
                detail={mail.reason ?? mail.from}
                url={mail.url}
              />
            ))}
          </BriefSection>
          {canWaitMail.length > 0 ? (
            <BriefSection
              title="Can wait"
              status={data.mail.status}
              notice={null}
              empty=""
              count={canWaitMail.length}
            >
              {canWaitMail.map((mail) => (
                <BriefItem
                  key={mail.id}
                  title={mail.subject}
                  detail={mail.reason ?? mail.from}
                  url={mail.url}
                />
              ))}
            </BriefSection>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.lg },
  body: { fontSize: 15, lineHeight: 21 },
  day: { fontSize: 20, fontWeight: "600" },
});
