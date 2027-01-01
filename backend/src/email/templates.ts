import { env } from "../config/env.js";
import { LOCALES, type Locale } from "../auth/locales.js";

/** Transactional e-mail texts. Every link opens the web app in the recipient's language. */
type Copy = { subject: string; body: string; button?: string; note?: string };

const COPY = {
  verify: {
    en: { subject: "Confirm your email address", body: "Hi {name}, confirm this address to finish setting up your Telzyra account.", button: "Confirm email", note: "The link works for 24 hours. If you did not create an account, ignore this message." },
    az: { subject: "E-poçt ünvanınızı təsdiqləyin", body: "Salam, {name}. Telzyra hesabınızın qurulmasını tamamlamaq üçün bu ünvanı təsdiqləyin.", button: "E-poçtu təsdiqlə", note: "Link 24 saat işləyir. Hesabı siz yaratmamısınızsa, bu məktuba məhəl qoymayın." },
    ru: { subject: "Подтвердите адрес эл. почты", body: "Здравствуйте, {name}! Подтвердите этот адрес, чтобы завершить настройку аккаунта Telzyra.", button: "Подтвердить адрес", note: "Ссылка действует 24 часа. Если вы не создавали аккаунт, просто проигнорируйте это письмо." },
    tr: { subject: "E-posta adresinizi doğrulayın", body: "Merhaba {name}, Telzyra hesabınızın kurulumunu tamamlamak için bu adresi doğrulayın.", button: "E-postayı doğrula", note: "Bağlantı 24 saat geçerlidir. Hesabı siz oluşturmadıysanız bu mesajı dikkate almayın." },
  },
  reset: {
    en: { subject: "Reset your Telzyra password", body: "Hi {name}, use the button below to choose a new password.", button: "Choose a new password", note: "The link works once, for 1 hour. If you did not ask for it, ignore this message: your password stays the same." },
    az: { subject: "Telzyra şifrənizi bərpa edin", body: "Salam, {name}. Yeni şifrə təyin etmək üçün aşağıdakı düyməni basın.", button: "Yeni şifrə təyin et", note: "Link bir dəfə və 1 saat ərzində işləyir. Bunu siz istəməmisinizsə, məktuba məhəl qoymayın: şifrəniz dəyişməyəcək." },
    ru: { subject: "Сброс пароля Telzyra", body: "Здравствуйте, {name}! Нажмите кнопку ниже, чтобы задать новый пароль.", button: "Задать новый пароль", note: "Ссылка одноразовая и действует 1 час. Если вы этого не запрашивали, проигнорируйте письмо: пароль не изменится." },
    tr: { subject: "Telzyra şifrenizi sıfırlayın", body: "Merhaba {name}, yeni bir şifre belirlemek için aşağıdaki düğmeyi kullanın.", button: "Yeni şifre belirle", note: "Bağlantı tek kullanımlıktır ve 1 saat geçerlidir. Bunu siz istemediyseniz mesajı dikkate almayın: şifreniz değişmez." },
  },
  passwordChanged: {
    en: { subject: "Your Telzyra password was changed", body: "Hi {name}, your password was just changed and other devices were logged out. If this was not you, reset your password now.", button: "Reset password" },
    az: { subject: "Telzyra şifrəniz dəyişdirildi", body: "Salam, {name}. Şifrəniz indicə dəyişdirildi və digər cihazlardan çıxış edildi. Bunu siz etməmisinizsə, şifrənizi dərhal bərpa edin.", button: "Şifrəni bərpa et" },
    ru: { subject: "Пароль Telzyra изменён", body: "Здравствуйте, {name}! Ваш пароль только что изменён, на других устройствах выполнен выход. Если это были не вы, сразу сбросьте пароль.", button: "Сбросить пароль" },
    tr: { subject: "Telzyra şifreniz değiştirildi", body: "Merhaba {name}, şifreniz az önce değiştirildi ve diğer cihazlardaki oturumlar kapatıldı. Bunu siz yapmadıysanız şifrenizi hemen sıfırlayın.", button: "Şifreyi sıfırla" },
  },
  emailChange: {
    en: { subject: "Confirm your new email address", body: "Hi {name}, confirm this address to use it for your Telzyra account. Until then the old address stays in use.", button: "Confirm new address", note: "The link works for 24 hours. If you did not ask for this, ignore this message." },
    az: { subject: "Yeni e-poçt ünvanınızı təsdiqləyin", body: "Salam, {name}. Bu ünvandan Telzyra hesabınızda istifadə etmək üçün onu təsdiqləyin. O vaxta qədər köhnə ünvan qalır.", button: "Yeni ünvanı təsdiqlə", note: "Link 24 saat işləyir. Bunu siz istəməmisinizsə, məktuba məhəl qoymayın." },
    ru: { subject: "Подтвердите новый адрес эл. почты", body: "Здравствуйте, {name}! Подтвердите этот адрес, чтобы использовать его для аккаунта Telzyra. До этого действует старый адрес.", button: "Подтвердить новый адрес", note: "Ссылка действует 24 часа. Если вы этого не запрашивали, не обращайте внимания на письмо." },
    tr: { subject: "Yeni e-posta adresinizi doğrulayın", body: "Merhaba {name}, bu adresi Telzyra hesabınızda kullanmak için doğrulayın. O zamana kadar eski adres geçerli kalır.", button: "Yeni adresi doğrula", note: "Bağlantı 24 saat geçerlidir. Bunu siz istemediyseniz bu mesajı dikkate almayın." },
  },
  emailChanged: {
    en: { subject: "Your Telzyra email address was changed", body: "Hi {name}, your account now uses {email}. If this was not you, write to hello@telzyra.com immediately." },
    az: { subject: "Telzyra e-poçt ünvanınız dəyişdirildi", body: "Salam, {name}. Hesabınız indi {email} ünvanından istifadə edir. Bunu siz etməmisinizsə, dərhal hello@telzyra.com ünvanına yazın." },
    ru: { subject: "Адрес эл. почты Telzyra изменён", body: "Здравствуйте, {name}! Теперь ваш аккаунт использует адрес {email}. Если это были не вы, сразу напишите на hello@telzyra.com." },
    tr: { subject: "Telzyra e-posta adresiniz değiştirildi", body: "Merhaba {name}, hesabınız artık {email} adresini kullanıyor. Bunu siz yapmadıysanız hemen hello@telzyra.com adresine yazın." },
  },
  triggerFailed: {
    en: { subject: "Workflow cannot check for new events: {workflow}", body: "“{workflow}” is active, but Telzyra cannot read new events from {app} ({code}). Nothing starts until this works again.", button: "Open workflow", note: "At most one message per workflow per day. You can turn these off in Settings." },
    az: { subject: "İş axını yeni hadisələri yoxlaya bilmir: {workflow}", body: "“{workflow}” aktivdir, amma Telzyra {app} tətbiqindən yeni hadisələri oxuya bilmir ({code}). Bu düzələnə qədər heç nə başlamır.", button: "İş axınını aç", note: "Hər iş axını üçün gündə ən çox bir məktub. Bunları Parametrlərdə söndürə bilərsiniz." },
    ru: { subject: "Процесс не может проверить новые события: {workflow}", body: "Процесс «{workflow}» активен, но Telzyra не может получить новые события из {app} ({code}). До исправления ничего не запускается.", button: "Открыть процесс", note: "Не более одного письма в день на процесс. Отключить их можно в настройках." },
    tr: { subject: "İş akışı yeni olayları denetleyemiyor: {workflow}", body: "“{workflow}” etkin, ancak Telzyra {app} uygulamasından yeni olayları okuyamıyor ({code}). Bu düzelene kadar hiçbir şey başlamaz.", button: "İş akışını aç", note: "Her iş akışı için günde en fazla bir mesaj. Bunları Ayarlar'dan kapatabilirsiniz." },
  },
  invite: {
    en: { subject: "{inviter} invited you to {workspace} on Telzyra", body: "{inviter} invited you to work together in the {workspace} workspace. Log in or sign up with this email address to accept.", button: "Accept invitation", note: "The invitation is valid for 7 days." },
    az: { subject: "{inviter} sizi Telzyra-da “{workspace}” iş sahəsinə dəvət edir", body: "{inviter} sizi “{workspace}” iş sahəsində birgə işləməyə dəvət edir. Qəbul etmək üçün bu e-poçt ünvanı ilə daxil olun və ya qeydiyyatdan keçin.", button: "Dəvəti qəbul et", note: "Dəvət 7 gün etibarlıdır." },
    ru: { subject: "{inviter} приглашает вас в «{workspace}» в Telzyra", body: "{inviter} приглашает вас работать вместе в пространстве «{workspace}». Чтобы принять приглашение, войдите или зарегистрируйтесь с этим адресом.", button: "Принять приглашение", note: "Приглашение действует 7 дней." },
    tr: { subject: "{inviter} sizi Telzyra'da “{workspace}” çalışma alanına davet etti", body: "{inviter} sizi “{workspace}” çalışma alanında birlikte çalışmaya davet etti. Kabul etmek için bu e-posta adresiyle giriş yapın veya kaydolun.", button: "Daveti kabul et", note: "Davet 7 gün geçerlidir." },
  },
  workflowFailed: {
    en: { subject: "Workflow failed: {workflow}", body: "Your workflow “{workflow}” failed at step “{step}” ({code}). Open it to see the details.", button: "Open workflow", note: "At most one message per workflow per day. You can turn these off in Settings." },
    az: { subject: "İş axını uğursuz oldu: {workflow}", body: "“{workflow}” iş axını “{step}” addımında uğursuz oldu ({code}). Təfərrüatlar üçün onu açın.", button: "İş axınını aç", note: "Hər iş axını üçün gündə ən çoxu bir məktub göndərilir. Parametrlərdə söndürə bilərsiniz." },
    ru: { subject: "Сбой процесса: {workflow}", body: "Процесс «{workflow}» завершился ошибкой на шаге «{step}» ({code}). Откройте его, чтобы увидеть подробности.", button: "Открыть процесс", note: "Не более одного письма в день на процесс. Отключить можно в настройках." },
    tr: { subject: "İş akışı başarısız oldu: {workflow}", body: "“{workflow}” iş akışınız “{step}” adımında başarısız oldu ({code}). Ayrıntılar için açın.", button: "İş akışını aç", note: "Her iş akışı için günde en fazla bir mesaj gönderilir. Ayarlardan kapatabilirsiniz." },
  },
  usageLimit: {
    en: { subject: "Monthly limit reached", body: "The {workspace} workspace has used all {limit} operations of its plan this month. Workflows stop until next month or an upgrade.", button: "View plans" },
    az: { subject: "Aylıq limit dolub", body: "“{workspace}” iş sahəsi bu ay planındakı bütün {limit} əməliyyatdan istifadə edib. İş axınları növbəti aya və ya plan yüksəldilənə qədər dayanır.", button: "Planlara bax" },
    ru: { subject: "Месячный лимит исчерпан", body: "Пространство «{workspace}» израсходовало все операции тарифа за месяц ({limit}). Процессы остановлены до следующего месяца или смены тарифа.", button: "Посмотреть тарифы" },
    tr: { subject: "Aylık sınıra ulaşıldı", body: "“{workspace}” çalışma alanı bu ay planındaki {limit} işlemin tamamını kullandı. İş akışları gelecek aya veya plan yükseltilene kadar durur.", button: "Planları gör" },
  },
  message: {
    en: { subject: "{subject}", body: "{text}", note: "Sent by a workflow in the {workspace} workspace." },
    az: { subject: "{subject}", body: "{text}", note: "“{workspace}” iş sahəsindəki iş axını tərəfindən göndərilib." },
    ru: { subject: "{subject}", body: "{text}", note: "Отправлено процессом из пространства «{workspace}»." },
    tr: { subject: "{subject}", body: "{text}", note: "“{workspace}” çalışma alanındaki bir iş akışı tarafından gönderildi." },
  },
} satisfies Record<string, Record<Locale, Copy>>;

const FALLBACK: Record<Locale, string> = {
  en: "If the button does not work, open this link:",
  az: "Düymə işləmirsə, bu linki açın:",
  ru: "Если кнопка не работает, откройте эту ссылку:",
  tr: "Düğme çalışmıyorsa bu bağlantıyı açın:",
};

export type TemplateId = keyof typeof COPY;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fill = (s: string, vars: Record<string, string>, map = (v: string) => v) => s.replace(/\{(\w+)\}/g, (_m, k: string) => map(vars[k] ?? ""));

export const asLocale = (v: unknown): Locale => (LOCALES.includes(v as Locale) ? (v as Locale) : "en");

/** Absolute link into the web app; English has no locale prefix. */
export function appLink(locale: Locale, path: string) {
  return `${env.APP_URL.replace(/\/+$/, "")}${locale === "en" ? "" : `/${locale}`}${path}`;
}

export function renderEmail(id: TemplateId, localeInput: string, vars: Record<string, string>, link?: string) {
  const locale = asLocale(localeInput);
  const c: Copy = COPY[id][locale];
  const subject = fill(c.subject, vars).replace(/[\r\n]+/g, " ").slice(0, 200);
  const text = [fill(c.body, vars), link, c.note && fill(c.note, vars), "Telzyra"].filter(Boolean).join("\n\n");
  const p = (s: string, style = "") => `<p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1f2433;${style}">${fill(s, vars, esc).replace(/\n/g, "<br>")}</p>`;
  const button = link && c.button ? `<p style="margin:0 0 20px"><a href="${esc(link)}" style="display:inline-block;background:#0c0f2c;color:#fff;text-decoration:none;font-size:15px;font-weight:500;padding:12px 20px;border-radius:8px">${esc(c.button)}</a></p>` : "";
  // Some mail apps block or restyle buttons: the address is also there as plain text.
  const fallback = button ? `<p style="margin:20px 0 0;padding-top:20px;border-top:1px solid #e6e8f0;font-size:12px;line-height:1.6;color:#6b7085">${esc(FALLBACK[locale])}<br><a href="${esc(link!)}" style="color:#3b3f8f;word-break:break-all">${esc(link!)}</a></p>` : "";
  // Shown next to the subject in the inbox list.
  const preview = `<div style="display:none;max-height:0;overflow:hidden">${fill(c.body, vars, esc).slice(0, 400)}</div>`;
  const html = `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head><body style="margin:0;background:#f6f7fb;padding:32px 16px;font-family:Inter,Segoe UI,Arial,sans-serif">${preview}<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e6e8f0;border-radius:16px;padding:32px"><p style="margin:0 0 24px;font-size:18px;font-weight:600;color:#0c0f2c">Telzyra</p>${p(c.body)}${button}${c.note ? p(c.note, "font-size:13px;color:#6b7085;margin:0") : ""}${fallback}</div></body></html>`;
  return { subject, text, html };
}
