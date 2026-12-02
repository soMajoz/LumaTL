use serde::{Deserialize, Serialize};
use std::borrow::Cow;
#[cfg(test)]
use std::sync::Mutex;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::Duration;
use zeroize::Zeroizing;

#[cfg(test)]
pub(crate) static TRANSLATION_MATCH_COUNT: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);

#[cfg(test)]
pub(crate) static MENU_LABEL_REQUEST_MASK: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);
#[cfg(test)]
pub(crate) static MENU_LABEL_EXACT_REQUEST_MASK: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);
#[cfg(test)]
pub(crate) static MENU_LABEL_MATCH_MASK: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);

#[cfg(test)]
pub(crate) const QA_VISIBLE_UI_LABELS: &[&str] = &[
    "SAMMY",
    "Sammy",
    "ACTION",
    "Action",
    "MAP",
    "Map",
    "STATS",
    "Stats",
    "My diary",
    "DIARY",
    "Questlog",
    "Quest Log",
    "QUEST LOG",
    "QUESTLOG",
    "Objectives",
    "OBJECTIVES",
    "PEOPLE",
    "PROFILE",
    "Profile",
    "INVENTORY",
    "Inventory",
    "My personal diary",
    "My personal diary.",
    "Emile Bangtail",
    "Samantha \"Sammy\" Bangtail - Homeless girl",
    "She is my sister.",
    "Despite me and Emile being good friends, she still keeps a lot to herself.",
    "CONSUMABLES",
    "Consumables",
    "Items that are consumed when used. Food, drink, cigarettes and the like.",
    "JUNK",
    "Junk",
    "Junk and scrap I have managed to collect and can probably sell on.",
    "CLOTH SCRAPS",
    "Cloth scraps",
    "Toggles assistive self-voicing.",
    "V Toggles assistive self-voicing.",
    "Are you sure you want to quit?",
    "Are you sure you want to return to the main menu?",
    "This will lose unsaved progress.",
    "Are you sure you want to return to the main menu? This will lose unsaved progress.",
    "Page 1",
    "EMPTY SLOT",
    "Empty Slot.",
    "Location - Common room",
    "Mood min(-10), add(-5), Allure add(-500)",
    "I am Samantha Bangtail. After fleeing my home city with my sister Emile, We were in a serious car accident and fled some lunatics chasing us.",
    "32 Sunday 23 Winter",
    "42 Tuesday 18 Winter",
    "SMOKED A ROLL-UP",
    "Smoked a roll-up",
    "You have received \"",
    "New town, new life",
    "YOU HAVE RECEIVED \"LOST AND ALONE\" DIARY ENTRY NEW TOWN, NEW LIFE ADDED",
    "Dance stage 0",
    "Wardrobe restricted True",
    "Pregnancy enabled True",
    "Danger days False",
    "Danger limit True",
    "Pregnancy 42 days",
    "Cumflation False",
    "Preg fantasy False",
    "Allure add(25)",
    "Fertility multi(2)",
];

#[cfg(test)]
pub(crate) static QA_VISIBLE_UI_REQUEST_MASK: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);
#[cfg(test)]
pub(crate) static QA_VISIBLE_UI_MATCH_MASK: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);
#[cfg(test)]
pub(crate) const QA_VISIBLE_CATEGORY_LABELS: &[&str] = &[
    "Reusable junk",
    "Cereal bar",
    "Impregnante",
    "Impregnante npc's",
];
#[cfg(test)]
pub(crate) static QA_VISIBLE_CATEGORY_REQUEST_MASK: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);
#[cfg(test)]
pub(crate) static QA_VISIBLE_CATEGORY_MATCH_MASK: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);
#[cfg(test)]
pub(crate) static QA_GAME_CALENDAR_OBSERVATIONS: Mutex<Vec<(String, bool)>> =
    Mutex::new(Vec::new());
#[cfg(test)]
pub(crate) static QA_FILE_TIME_OBSERVATIONS: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());
#[cfg(test)]
pub(crate) static QA_OBJECTIVE_UPDATE_REQUESTED: AtomicBool = AtomicBool::new(false);
#[cfg(test)]
pub(crate) static QA_OBJECTIVE_UPDATE_TRANSLATED: AtomicBool = AtomicBool::new(false);

#[cfg(test)]
fn qa_visible_ui_label_index(text: &str) -> Option<usize> {
    let mut stripped = String::with_capacity(text.len());
    let mut inside_markup = false;
    for character in text.chars() {
        match character {
            '{' => inside_markup = true,
            '}' if inside_markup => inside_markup = false,
            _ if inside_markup => {}
            _ => stripped.push(character),
        }
    }
    let normalized = stripped.split_whitespace().collect::<Vec<_>>().join(" ");
    QA_VISIBLE_UI_LABELS
        .iter()
        .position(|label| normalized == *label)
}

#[cfg(test)]
pub(crate) fn record_visible_ui_request(text: &str, translated: bool) {
    let mut stripped = String::with_capacity(text.len());
    let mut inside_markup = false;
    for character in text.chars() {
        match character {
            '{' => inside_markup = true,
            '}' if inside_markup => inside_markup = false,
            _ if inside_markup => {}
            _ => stripped.push(character),
        }
    }
    let normalized = stripped.split_whitespace().collect::<Vec<_>>().join(" ");
    if let Some(index) = qa_visible_ui_label_index(text) {
        let bit = 1usize << index;
        QA_VISIBLE_UI_REQUEST_MASK.fetch_or(bit, Ordering::Relaxed);
        if translated {
            QA_VISIBLE_UI_MATCH_MASK.fetch_or(bit, Ordering::Relaxed);
        }
    }

    for (index, label) in QA_VISIBLE_CATEGORY_LABELS.iter().enumerate() {
        let bit = 1usize << index;
        if normalized.eq_ignore_ascii_case(label) {
            QA_VISIBLE_CATEGORY_REQUEST_MASK.fetch_or(bit, Ordering::Relaxed);
            if translated {
                QA_VISIBLE_CATEGORY_MATCH_MASK.fetch_or(bit, Ordering::Relaxed);
            }
        }
    }

    if let Some(localized) = localize_game_calendar(&normalized) {
        let mut observations = QA_GAME_CALENDAR_OBSERVATIONS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if observations.len() < 8 && !observations.iter().any(|(sample, _)| sample == &normalized) {
            observations.push((
                normalized.clone(),
                translated && localized != stripped.trim(),
            ));
        }
    }

    if is_thefixer_objective_update(&normalized) {
        QA_OBJECTIVE_UPDATE_REQUESTED.store(true, Ordering::Relaxed);
        if translated {
            QA_OBJECTIVE_UPDATE_TRANSLATED.store(true, Ordering::Relaxed);
        }
    }
}

#[cfg(test)]
pub(crate) fn record_file_time_observation(source: &str, translated: &str) {
    const MONTHS: &[&str] = &[
        "January",
        "February",
        "March",
        "April",
        "May",
        "June",
        "July",
        "August",
        "September",
        "October",
        "November",
        "December",
    ];

    const WEEKDAYS: &[&str] = &[
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
        "Sunday",
    ];

    let weekday_fragment = source
        .trim()
        .strip_suffix(',')
        .is_some_and(|weekday| WEEKDAYS.iter().any(|known| weekday == *known));
    let has_english_month = source
        .split(|character: char| !character.is_ascii_alphabetic())
        .any(|word| MONTHS.iter().any(|month| word.eq_ignore_ascii_case(month)));
    let has_clock_time = source.split_whitespace().any(|word| {
        let Some((hour, minute)) = word.split_once(':') else {
            return false;
        };
        hour.len() == 2
            && minute.len() == 2
            && hour.bytes().all(|byte| byte.is_ascii_digit())
            && minute.bytes().all(|byte| byte.is_ascii_digit())
    });

    if !weekday_fragment && (!has_english_month || !has_clock_time) {
        return;
    }

    let source = source.split_whitespace().collect::<Vec<_>>().join(" ");
    let translated = translated.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut observations = QA_FILE_TIME_OBSERVATIONS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if observations.len() < 16 && !observations.iter().any(|(sample, _)| sample == &source) {
        observations.push((source, translated));
    }
}

#[cfg(test)]
pub(crate) fn record_menu_label_request(text: &str, translated: bool) {
    let normalized = text
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase();
    for (index, label) in [
        "new game",
        "load game",
        "options",
        "controls",
        "patreon",
        "quit game",
        "history",
        "save game",
        "main menu",
    ]
    .iter()
    .enumerate()
    {
        let bit = 1usize << index;
        if normalized.contains(label) {
            MENU_LABEL_REQUEST_MASK.fetch_or(bit, Ordering::Relaxed);
            if normalized == *label {
                MENU_LABEL_EXACT_REQUEST_MASK.fetch_or(bit, Ordering::Relaxed);
            }
            if translated {
                MENU_LABEL_MATCH_MASK.fetch_or(bit, Ordering::Relaxed);
            }
        }
    }
}

const CONTROL_REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const EVENT_REQUEST_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Clone, Deserialize)]
pub struct ProviderArtifact {
    pub ciphertext_base64: String,
    pub key_base64: String,
    pub payload: ProviderPayload,
}

#[derive(Clone, Deserialize)]
pub struct ProviderPayload {
    pub algorithm: String,
    pub nonce: String,
    pub auth_tag: String,
    pub ciphertext_sha256: String,
    pub size: usize,
}

#[derive(Clone, Serialize)]
pub struct ProviderHandle {
    pub pipe_name: String,
    pub protocol: u8,
    #[serde(skip)]
    stop_signal: Arc<AtomicBool>,
}

fn normalized_translation_key(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn normalized_translation_alias(value: &str) -> String {
    format!("\u{0}{}", normalized_translation_key(value))
}

fn normalized_case_insensitive_translation_alias(value: &str) -> String {
    format!("\u{1}{}", normalized_translation_key(value).to_lowercase())
}

fn is_identity_translation(source: &str, translation: &str) -> bool {
    normalized_translation_key(source)
        .eq_ignore_ascii_case(&normalized_translation_key(translation))
}

fn add_normalized_translation_aliases(
    translations: &mut std::collections::HashMap<String, String>,
) {
    let aliases = translations
        .iter()
        .filter(|(source, _)| !source.starts_with('\u{0}') && !source.starts_with('\u{1}'))
        .flat_map(|(source, translation)| {
            let mut aliases = vec![
                (normalized_translation_alias(source), translation.clone()),
                (
                    normalized_case_insensitive_translation_alias(source),
                    translation.clone(),
                ),
            ];
            if !source.starts_with("(-") && !source.ends_with("-)") {
                aliases.push((
                    normalized_translation_alias(&format!("(-{source}-)")),
                    format!("(-{translation}-)"),
                ));
                aliases.push((
                    normalized_case_insensitive_translation_alias(&format!("(-{source}-)")),
                    format!("(-{translation}-)"),
                ));
            }
            aliases
        })
        .collect::<Vec<_>>();
    let mut conflicts = std::collections::HashSet::new();
    for (alias, translation) in aliases {
        if let Some(existing) = translations.get(&alias) {
            if existing != &translation {
                conflicts.insert(alias);
            }
        } else if !conflicts.contains(&alias) {
            translations.insert(alias, translation);
        }
    }
    for alias in conflicts {
        translations.remove(&alias);
    }
}

fn translated_text<'a>(
    translations: &'a std::collections::HashMap<String, String>,
    text: &'a str,
) -> Cow<'a, str> {
    // Save-slot timestamps are generated from the host locale and may not be
    // present in the approved package map. Handle them before exact dictionary
    // lookups, including when Ren'Py has inserted a line break for the slot.
    if let Some(localized_file_time) = localize_file_time(text) {
        return Cow::Owned(localized_file_time);
    }

    if let Some(label) = localize_approved_navigation_override(text) {
        return Cow::Borrowed(label);
    }

    // These exact navigation labels use the casing and compact wording from
    // the Russian UI, even when the approved dictionary has a different form.
    if let Some(label) = localize_approved_navigation_label(text) {
        return Cow::Borrowed(label);
    }

    if let Some(confirmation_text) = localize_approved_confirmation_text(text) {
        return Cow::Borrowed(confirmation_text);
    }

    if let Some(translation) = translations
        .get(text)
        .or_else(|| translations.get(&normalized_translation_alias(text)))
        .or_else(|| translations.get(&normalized_case_insensitive_translation_alias(text)))
    {
        if !is_identity_translation(text, translation) {
            if let Some(localized_name) = localize_known_fixer_names_in_text(translation) {
                return Cow::Owned(localized_name);
            }
            return Cow::Borrowed(translation);
        }
    }

    if is_approved_fixer_profile_title(text) {
        return Cow::Borrowed("Саманта «Сэмми» Бангтейл");
    }

    if let Some(label) = localize_approved_thefixer_ui_label(text) {
        return Cow::Owned(label.to_string());
    }

    if let Some(control_text) = localize_approved_assistive_voicing(text) {
        return Cow::Owned(control_text);
    }

    if let Some(translation) = localize_approved_objective_update(translations, text) {
        return Cow::Owned(translation);
    }

    if let Some(translation) = localize_approved_thefixer_notification(translations, text) {
        return Cow::Owned(translation);
    }

    // Ren'Py formats the save-page label before `config.replace_text` runs,
    // while The Fixer mapping stores the reviewed `Page {}` template. Only
    // interpolate an all-digit page number through that exact approved key.
    if let Some(page_number) = text.strip_prefix("Page ").filter(|value| {
        !value.is_empty() && value.chars().all(|character| character.is_ascii_digit())
    }) {
        if let Some(template_translation) = translations.get("Page {}") {
            if template_translation.matches("{}").count() == 1 {
                return Cow::Owned(template_translation.replacen("{}", page_number, 1));
            }
        }
    }

    if let Some(localized_value) = translate_approved_runtime_value(translations, text) {
        return Cow::Owned(localized_value);
    }

    if let Some(localized_value) = translate_approved_name_template(translations, text) {
        return Cow::Owned(localized_value);
    }

    if let Some(localized_value) = localize_approved_profile_text(translations, text) {
        return Cow::Owned(localized_value);
    }

    if let Some(translation) = localize_approved_thefixer_screenshot_text(text) {
        return Cow::Owned(translation.to_string());
    }

    if let Some(localized_value) = localize_approved_debug_stat(text) {
        return Cow::Owned(localized_value);
    }

    if let Some(localized_game_calendar) = localize_game_calendar(text) {
        return Cow::Owned(localized_game_calendar);
    }

    if let Some(localized_name) = localize_known_fixer_names_in_text(text) {
        return Cow::Owned(localized_name);
    }

    Cow::Borrowed(text)
}

fn is_approved_fixer_profile_title(text: &str) -> bool {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .eq_ignore_ascii_case("Samantha \"Sammy\" Bangtail - Homeless girl")
}

fn localize_approved_navigation_override(text: &str) -> Option<&'static str> {
    let normalized = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match normalized.as_str() {
        "Back" => Some("Назад"),
        "BACK" => Some("НАЗАД"),
        _ => None,
    }
}

fn localize_approved_navigation_label(text: &str) -> Option<&'static str> {
    let normalized = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match normalized.as_str() {
        "NEW GAME" | "New Game" | "New game" => Some("НОВАЯ ИГРА"),
        "LOAD GAME" | "Load Game" | "Load game" => Some("ЗАГРУЗИТЬ"),
        "OPTIONS" | "Options" => Some("НАСТРОЙКИ"),
        "CONTROLS" | "Controls" => Some("УПРАВЛЕНИЕ"),
        "SAVE GAME" | "Save Game" => Some("СОХРАНИТЬ"),
        "MAIN MENU" | "Main Menu" => Some("В МЕНЮ"),
        "HISTORY" | "History" => Some("ИСТОРИЯ"),
        "END REPLAY" | "End Replay" => Some("ЗАКОНЧИТЬ ПОВТОР"),
        "PATREON" | "Patreon" => Some("Patreon"),
        "QUIT GAME" | "Quit Game" | "Quit game" => Some("ВЫЙТИ"),
        "ACTION" => Some("ДЕЙСТВИЕ"),
        "Action" => Some("ДЕЙСТВИЕ"),
        "MAP" => Some("КАРТА"),
        "Map" => Some("КАРТА"),
        "QUEST LOG" | "QUESTLOG" | "Quest Log" | "Questlog" => Some("ЗАДАНИЯ"),
        "OBJECTIVES" | "Objectives" => Some("ЦЕЛИ"),
        "STATS" | "Stats" => Some("СТАТЫ"),
        "MY DIARY" | "My diary" => Some("МОЙ ДНЕВНИК"),
        "DIARY" | "Diary" => Some("ДНЕВНИК"),
        "PEOPLE" | "People" => Some("ЛЮДИ"),
        "PROFILE" | "Profile" => Some("ПРОФИЛЬ"),
        "INVENTORY" | "Inventory" => Some("ИНВЕНТАРЬ"),
        "CONSUMABLES" | "Consumables" => Some("РАСХОДНИКИ"),
        "JUNK" | "Junk" => Some("ХЛАМ"),
        "CLOTH SCRAPS" | "Cloth scraps" => Some("ОБРЫВКИ ТКАНИ"),
        _ => None,
    }
}

fn localize_approved_confirmation_text(text: &str) -> Option<&'static str> {
    let normalized = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match normalized.as_str() {
        "Are you sure you want to return to the main menu?" => {
            Some("Вы уверены, что хотите вернуться в главное меню?")
        }
        "This will lose unsaved progress." => Some("Несохранённый прогресс будет потерян."),
        "Are you sure you want to return to the main menu? This will lose unsaved progress." => {
            Some("Вы уверены, что хотите вернуться в главное меню? Несохранённый прогресс будет потерян.")
        }
        _ => None,
    }
}

fn localize_approved_thefixer_ui_label(text: &str) -> Option<&'static str> {
    let normalized = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match normalized.as_str() {
        "ACTION" => Some("ДЕЙСТВИЕ"),
        "Action" => Some("Действие"),
        "MAP" => Some("КАРТА"),
        "Map" => Some("Карта"),
        "QUEST LOG" | "QUESTLOG" => Some("ЗАДАНИЯ"),
        "Quest Log" | "Questlog" => Some("Задания"),
        "OBJECTIVES" => Some("ЦЕЛИ"),
        "Objectives" => Some("Цели"),
        "STATS" => Some("СТАТЫ"),
        "Stats" => Some("Статы"),
        "DIARY" => Some("ДНЕВНИК"),
        "Diary" => Some("Дневник"),
        "PEOPLE" => Some("ЛЮДИ"),
        "People" => Some("Люди"),
        "PROFILE" => Some("ПРОФИЛЬ"),
        "Profile" => Some("Профиль"),
        "INVENTORY" => Some("ИНВЕНТАРЬ"),
        "Inventory" => Some("Инвентарь"),
        "CONSUMABLES" => Some("РАСХОДНИКИ"),
        "Consumables" => Some("Расходники"),
        "JUNK" => Some("ХЛАМ"),
        "Junk" => Some("Хлам"),
        "CLOTH SCRAPS" => Some("ОБРЫВКИ ТКАНИ"),
        "SURVIVOR ORIGIN" => Some("Происхождение выжившего"),
        "Cloth scraps" => Some("Обрывки ткани"),
        "Survivor origin" => Some("Происхождение выжившего"),
        "NEW GAME" => Some("НОВАЯ ИГРА"),
        "New Game" => Some("Новая игра"),
        "LOAD GAME" => Some("ЗАГРУЗИТЬ"),
        "Load Game" => Some("Загрузить"),
        "PATREON" | "Patreon" => Some("Patreon"),
        "SAVE GAME" => Some("СОХРАНИТЬ"),
        "Save Game" => Some("Сохранить"),
        "QUIT GAME" => Some("ВЫЙТИ"),
        "Quit Game" => Some("Выйти"),
        "MAIN MENU" => Some("В МЕНЮ"),
        "Main Menu" => Some("В меню"),
        "My personal diary" => Some("Мой личный дневник"),
        "She is my sister." => Some("Она моя сестра."),
        "Junk and scrap I have managed to collect and can probably sell on." => {
            Some("Хлам и обломки, которые я собрала и, возможно, смогу продать.")
        }
        "Location - Common room" => Some("Место: общая комната"),
        "Impregnante" => Some("Оплодотворить"),
        "Impregnante npc's" => Some("Оплодотворить NPC"),
        "EMPTY SLOT" => Some("ПУСТОЙ СЛОТ"),
        "EMPTY SLOT." => Some("ПУСТОЙ СЛОТ."),
        "Empty slot" | "Empty Slot" => Some("Пустой слот"),
        "Empty slot." | "Empty Slot." => Some("Пустой слот."),
        "Mouse Wheel Up" => Some("Колесо мыши вверх"),
        "Click Rollback Side" => Some("Нажатие боковой кнопки — откат"),
        "Mouse Wheel Up Click Rollback Side" => {
            Some("Колесо мыши вверх\nНажатие боковой кнопки — откат")
        }
        "Slum row" => Some("Трущобная улица"),
        "Slum still" => Some("Винокурня в трущобах"),
        _ => None,
    }
}

fn localize_approved_assistive_voicing(text: &str) -> Option<String> {
    let normalized = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let (key_prefix, label) = normalized
        .strip_prefix("V ")
        .map(|label| ("V ", label))
        .unwrap_or(("", normalized.as_str()));
    if label == "Toggles assistive self-voicing." {
        return Some(format!("{key_prefix}Переключает голосовое сопровождение."));
    }

    // Keep Ren'Py's help link intact while translating its visible label.
    const LINK_OPEN: &str = "{a=https://www.renpy.org/l/voicing}";
    let (prefix, rest) = label.split_once(LINK_OPEN)?;
    let (link_text, suffix) = rest.split_once("{/a}")?;
    if prefix == "Toggles assistive " && link_text == "self-voicing" && suffix == "." {
        Some(format!(
            "{key_prefix}Переключает {LINK_OPEN}голосовое сопровождение{{/a}}."
        ))
    } else {
        None
    }
}

fn localize_approved_thefixer_screenshot_text(text: &str) -> Option<&'static str> {
    let normalized = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match normalized.as_str() {
        "Emile?" => Some("Эмиль?"),
        "Are you sure you want to quit?" => Some("Вы уверены, что хотите выйти из игры?"),
        "Are you sure you want to return to the main menu? This will lose unsaved progress." => {
            Some("Вы уверены, что хотите вернуться в главное меню? Несохранённый прогресс будет потерян.")
        }
        "I am Samantha Bangtail. After fleeing my home city with my sister Emile, We were in a serious car accident and fled some lunatics chasing us." => {
            Some("Я Саманта Бангтейл. После того как мы с сестрой Эмиль бежали из родного города, мы попали в серьёзную аварию и спасались от преследовавших нас безумцев.")
        }
        "SMOKED A ROLL-UP" => Some("ВЫКУРИЛА САМОКРУТКУ"),
        "Smoked a roll-up" => Some("Выкурила самокрутку"),
        "NEW TOWN, NEW LIFE" => Some("НОВЫЙ ГОРОД, НОВАЯ ЖИЗНЬ"),
        "New town, new life" => Some("Новый город, новая жизнь"),
        "YOU HAVE RECEIVED \"LOST AND ALONE\" DIARY ENTRY NEW TOWN, NEW LIFE ADDED" => {
            Some("ПОЛУЧЕНА ЗАПИСЬ В ДНЕВНИКЕ «ПОТЕРЯННАЯ И ОДИНОКАЯ»; ДОБАВЛЕНА ЗАПИСЬ «НОВЫЙ ГОРОД, НОВАЯ ЖИЗНЬ»")
        }
        "I have no idea what is going on. My sister and I were just driving to a place we had heard was a bit of a safe haven, when somehow my sister crashed the car we were driving." => {
            Some("Я не понимаю, что происходит. Мы с сестрой просто ехали в место, которое считалось относительно безопасным, но каким-то образом она разбила нашу машину.")
        }
        "Before I knew it, people were shouting and coming after us. We just ran! I managed to somehow get past the checkpoint in the confusion but when I looked back I realised I was alone." => {
            Some("Не успела я опомниться, как люди начали кричать и гнаться за нами. Мы бросились бежать! В суматохе мне удалось проскочить блокпост, но, оглянувшись, я поняла, что осталась одна.")
        }
        "After getting into a car crash on the way to Blaston, we ended up separated. I hope she is okay and we can manage to meet up again soon." => {
            Some("По дороге в Бластон мы попали в аварию и потеряли друг друга. Надеюсь, с ней всё в порядке и скоро мы снова встретимся.")
        }
        "Despite me and Emile being good friends, she still keeps a lot to herself." => {
            Some("Хотя мы с ней хорошо дружим, она всё равно многое держит при себе.")
        }
        _ => None,
    }
}

fn is_thefixer_objective_update(text: &str) -> bool {
    text.ends_with("\" objectives updated") || text.ends_with("\" OBJECTIVES UPDATED")
}

fn localize_approved_objective_update(
    translations: &std::collections::HashMap<String, String>,
    text: &str,
) -> Option<String> {
    let uppercase = text.ends_with("\" OBJECTIVES UPDATED");
    if !is_thefixer_objective_update(text) {
        return None;
    }

    let suffix_length = if uppercase {
        "\" OBJECTIVES UPDATED".len()
    } else {
        "\" objectives updated".len()
    };
    let mut title = text[..text.len() - suffix_length].trim();
    let quoted = title.starts_with('"');
    if quoted {
        title = title[1..].trim();
    }
    if title.is_empty() {
        return None;
    }

    let exact_translation = translations.get(title);
    let case_insensitive_translations = if exact_translation.is_none() {
        translations
            .iter()
            .filter(|(source, _)| {
                !source.starts_with('\u{0}')
                    && !source.starts_with('\u{1}')
                    && source.eq_ignore_ascii_case(title)
            })
            .map(|(_, translation)| translation)
            .collect::<std::collections::HashSet<_>>()
    } else {
        std::collections::HashSet::new()
    };
    let translated_title = exact_translation
        .or_else(|| {
            (case_insensitive_translations.len() == 1)
                .then(|| *case_insensitive_translations.iter().next().unwrap())
        })
        .map(String::as_str)
        .unwrap_or(title);

    let (title_prefix, title_suffix) = if quoted { ("«", "»") } else { ("", "") };
    let (title, update) = if uppercase {
        (translated_title.to_uppercase(), "ЦЕЛИ ЗАДАНИЯ ОБНОВЛЕНЫ")
    } else {
        (translated_title.to_string(), "Цели задания обновлены")
    };
    Some(format!("{title_prefix}{title}{title_suffix}: {update}"))
}

fn contains_cyrillic(text: &str) -> bool {
    text.chars()
        .any(|character| matches!(character, '\u{0400}'..='\u{052f}'))
}

fn find_approved_translation_fast<'a>(
    translations: &'a std::collections::HashMap<String, String>,
    source: &str,
) -> Option<&'a str> {
    translations
        .get(source)
        .or_else(|| translations.get(&normalized_translation_alias(source)))
        .or_else(|| translations.get(&normalized_case_insensitive_translation_alias(source)))
        .filter(|translation| contains_cyrillic(translation))
        .map(String::as_str)
}

fn find_approved_translation<'a>(
    translations: &'a std::collections::HashMap<String, String>,
    source: &str,
) -> Option<&'a str> {
    if let Some(translation) = find_approved_translation_fast(translations, source) {
        return Some(translation);
    }

    let case_insensitive_matches = translations
        .iter()
        .filter(|(candidate, translation)| {
            !candidate.starts_with('\u{0}')
                && !candidate.starts_with('\u{1}')
                && candidate.eq_ignore_ascii_case(source)
                && contains_cyrillic(translation)
        })
        .map(|(_, translation)| translation.as_str())
        .collect::<std::collections::HashSet<_>>();

    if case_insensitive_matches.len() == 1 {
        return case_insensitive_matches.iter().next().copied();
    }

    let case_folded_translations = case_insensitive_matches
        .iter()
        .map(|translation| translation.to_lowercase())
        .collect::<std::collections::HashSet<_>>();
    if case_folded_translations.len() == 1 {
        return case_insensitive_matches
            .iter()
            .copied()
            .find(|translation| translation.chars().any(char::is_lowercase))
            .or_else(|| case_insensitive_matches.iter().next().copied());
    }

    None
}

fn localize_approved_thefixer_notification(
    translations: &std::collections::HashMap<String, String>,
    text: &str,
) -> Option<String> {
    let (prefix, suffix, message_prefix) = if text
        .get(.."You have received \"".len())
        .is_some_and(|value| value.eq_ignore_ascii_case("You have received \""))
    {
        ("You have received \"", "\"", "Получено: ")
    } else if text
        .get(.."Diary entry ".len())
        .is_some_and(|value| value.eq_ignore_ascii_case("Diary entry "))
        && text.to_ascii_lowercase().ends_with(" added")
    {
        ("Diary entry ", " added", "Запись в дневнике: ")
    } else {
        return None;
    };

    let title = text.get(prefix.len()..text.len().checked_sub(suffix.len())?)?;
    if title.is_empty() {
        return None;
    }
    let translated_title = find_approved_translation(translations, title)?;
    let notification = format!("{message_prefix}«{translated_title}»");
    if text == text.to_uppercase() {
        Some(notification.to_uppercase())
    } else {
        Some(notification)
    }
}

#[derive(Clone, Copy)]
enum ApprovedRuntimeValue {
    Boolean,
    Number,
    NumberOfDays,
}

const APPROVED_FIXER_RUNTIME_TEMPLATES: &[(&str, ApprovedRuntimeValue)] = &[
    (
        "Wardrobe restricted [wardrobe_restricted]",
        ApprovedRuntimeValue::Boolean,
    ),
    (
        "Pregnancy enabled [cheat_pregnancy_enabled]",
        ApprovedRuntimeValue::Boolean,
    ),
    (
        "Danger days [danger_content]",
        ApprovedRuntimeValue::Boolean,
    ),
    (
        "Danger limit [danger_day_limit]",
        ApprovedRuntimeValue::Boolean,
    ),
    (
        "Cumflation [cheat_fetish_cumflation]",
        ApprovedRuntimeValue::Boolean,
    ),
    (
        "Preg fantasy [cheat_fetish_preg_fantasy]",
        ApprovedRuntimeValue::Boolean,
    ),
    (
        "Dance stage [school_dance_quest_show_count]",
        ApprovedRuntimeValue::Number,
    ),
    (
        "Pregnancy [global_pregnancy_length] days",
        ApprovedRuntimeValue::NumberOfDays,
    ),
];

const APPROVED_FIXER_NAME_TEMPLATES: &[(&str, &[&str])] = &[(
    "I am [fname] [sname]. After fleeing my home city with my sister [emile.name], We were in a serious car accident and fled some lunatics chasing us.",
    &["[fname]", "[sname]", "[emile.name]"],
)];

fn is_safe_runtime_name(value: &str) -> bool {
    !value.is_empty()
        && value.chars().count() <= 40
        && value.chars().all(|character| {
            character.is_alphabetic() || matches!(character, ' ' | '-' | '\'' | '’' | '.')
        })
}

fn localize_known_fixer_name(value: &str) -> &str {
    match value {
        "Samantha" => "Саманта",
        "Sammy" => "Сэмми",
        "Bangtail" => "Бангтейл",
        "Emile" => "Эмиль",
        _ => value,
    }
}

fn localize_safe_runtime_name(value: &str) -> Option<String> {
    if is_safe_runtime_name(value) {
        return Some(localize_known_fixer_name(value).to_string());
    }

    let mut remaining = value;
    let mut plain_name = String::new();
    let mut localized_name = String::new();
    let mut bold_open = false;
    let mut saw_markup = false;

    while !remaining.is_empty() {
        if let Some(tag_start) = remaining.find('{') {
            let segment = &remaining[..tag_start];
            if !segment.is_empty() && !is_safe_runtime_name(segment) {
                return None;
            }
            plain_name.push_str(segment);
            localized_name.push_str(localize_known_fixer_name(segment));

            let tag_end = remaining[tag_start..].find('}')? + tag_start;
            let tag = &remaining[tag_start + 1..tag_end];
            match tag {
                "b=bold" if !bold_open => {
                    bold_open = true;
                    localized_name.push_str("{b=bold}");
                }
                "/b" if bold_open => {
                    bold_open = false;
                    localized_name.push_str("{/b}");
                }
                _ => return None,
            }
            saw_markup = true;
            remaining = &remaining[tag_end + 1..];
        } else {
            if !is_safe_runtime_name(remaining) {
                return None;
            }
            plain_name.push_str(remaining);
            localized_name.push_str(localize_known_fixer_name(remaining));
            remaining = "";
        }
    }

    (saw_markup && !bold_open && is_safe_runtime_name(&plain_name)).then_some(localized_name)
}

fn translate_approved_name_template(
    translations: &std::collections::HashMap<String, String>,
    text: &str,
) -> Option<String> {
    for (source_template, placeholders) in APPROVED_FIXER_NAME_TEMPLATES {
        let Some(translation_template) = translations.get(*source_template) else {
            continue;
        };
        let mut source_cursor = *source_template;
        let mut runtime_cursor = text;
        let mut localized_values = Vec::with_capacity(placeholders.len());

        for placeholder in *placeholders {
            let (literal_prefix, after_placeholder) = source_cursor.split_once(placeholder)?;
            runtime_cursor = runtime_cursor.strip_prefix(literal_prefix)?;
            let next_placeholder = placeholders
                .iter()
                .skip_while(|candidate| **candidate != *placeholder)
                .nth(1);
            let literal_suffix = next_placeholder
                .and_then(|next| {
                    after_placeholder
                        .find(next)
                        .map(|end| &after_placeholder[..end])
                })
                .unwrap_or(after_placeholder);
            let value_end = runtime_cursor.find(literal_suffix)?;
            let value = &runtime_cursor[..value_end];
            localized_values.push(localize_safe_runtime_name(value)?);
            runtime_cursor = runtime_cursor[value_end..].strip_prefix(literal_suffix)?;
            source_cursor = after_placeholder.strip_prefix(literal_suffix)?;
        }

        if runtime_cursor != source_cursor {
            continue;
        }

        let mut translated = translation_template.clone();
        for (placeholder, value) in placeholders.iter().zip(localized_values) {
            if translated.matches(placeholder).count() != 1 {
                return None;
            }
            translated = translated.replacen(placeholder, &value, 1);
        }
        return Some(translated);
    }
    None
}

fn localize_approved_profile_text(
    translations: &std::collections::HashMap<String, String>,
    text: &str,
) -> Option<String> {
    if text.starts_with("I currently look like a short girl with ") {
        return localize_approved_appearance_description(text);
    }

    if text.starts_with("My clothing is considered ")
        || text.starts_with("I am wearing ")
        || text.starts_with("I lost my virginity to ")
    {
        return translate_approved_profile_segments(translations, text);
    }

    None
}

fn localize_approved_appearance_description(text: &str) -> Option<String> {
    let remainder = text.strip_prefix("I currently look like a short girl with ")?;
    let (hair, remainder) = remainder.split_once(" hair, ")?;
    let (eyes, remainder) = remainder.split_once(" eyes and have ")?;
    let (breasts, tail) = [
        "small, perky breasts",
        "firm, modest breasts",
        "massive breasts",
    ]
    .iter()
    .find_map(|breasts| remainder.strip_prefix(breasts).map(|tail| (*breasts, tail)))?;

    let hair = match hair {
        "red" | "orange" => "рыжими",
        "yellow" => "светлыми",
        "lime" => "салатовыми",
        "green" => "зелёными",
        "light green" => "светло-зелёными",
        "sky blue" | "light blue" => "голубыми",
        "blue" => "синими",
        "purple" => "фиолетовыми",
        "pink" | "hot pink" => "розовыми",
        "black" => "чёрными",
        "white" => "белыми",
        "grey" => "серыми",
        "dark grey" => "тёмно-серыми",
        "brown" => "каштановыми",
        _ => return None,
    };
    let eyes = match eyes {
        "brown" => "карими",
        "red" | "orange" => "рыжими",
        "yellow" => "жёлтыми",
        "lime" => "салатовыми",
        "green" => "зелёными",
        "light green" => "светло-зелёными",
        "sky blue" | "light blue" => "голубыми",
        "blue" => "синими",
        "purple" => "фиолетовыми",
        "pink" | "hot pink" => "розовыми",
        "black" => "чёрными",
        "white" => "светлыми",
        "grey" => "серыми",
        "dark grey" => "тёмно-серыми",
        _ => return None,
    };
    let breasts = match breasts {
        "small, perky breasts" => "небольшой упругой грудью",
        "firm, modest breasts" => "упругой грудью скромного размера",
        "massive breasts" => "очень большой грудью",
        _ => return None,
    };
    let translated_tail = match tail {
        " and a huge belly. It is obvious that I am heavily pregnant." => {
            "и огромным животом. Очевидно, я на позднем сроке беременности."
        }
        ". I can no longer hide my large belly and it is obvious I am pregnant." => {
            ". Я уже не могу скрывать большой живот, и очевидно, что я беременна."
        }
        " and a belly that is slowly growing, but if I keep it covered it is not obvious I am pregnant." => {
            "и постепенно растущим животом, но пока я его скрываю, беременность незаметна."
        }
        " and a bit of a belly that should probably be dealt with." => {
            "и небольшим животом, с которым, пожалуй, стоит что-то сделать."
        }
        " with a slim waist that has some muscle definition." => {
            "и стройной талией с заметным рельефом."
        }
        " with a slim waist with strong muscle definition." => {
            "и стройной талией с хорошо заметным рельефом."
        }
        " with a slim waist." => "и стройной талией.",
        _ => return None,
    };

    Some(format!(
        "Сейчас я выгляжу как невысокая девушка с {hair} волосами, {eyes} глазами, {breasts} {translated_tail}"
    ))
}

fn translate_approved_profile_segments(
    translations: &std::collections::HashMap<String, String>,
    text: &str,
) -> Option<String> {
    let mut cursor = 0;
    let mut segments = Vec::new();

    while cursor < text.len() {
        let mut end = text.len();
        let mut match_result = None;
        while end > cursor {
            if text.is_char_boundary(end) {
                let source = &text[cursor..end];
                if let Some(translation) = find_approved_translation_fast(translations, source) {
                    match_result = Some((end, translation));
                    break;
                }
            }
            end -= 1;
            while end > cursor && !text.is_char_boundary(end) {
                end -= 1;
            }
        }

        if let Some((next_cursor, translation)) = match_result {
            segments.push(translation.trim().to_string());
            cursor = next_cursor;
        } else {
            let character = text[cursor..].chars().next()?;
            if character.is_whitespace() {
                cursor += character.len_utf8();
            } else {
                return None;
            }
        }
    }

    (segments.len() > 1).then(|| segments.join(" "))
}

fn localize_known_fixer_names_in_text(text: &str) -> Option<String> {
    const NAMES: &[(&str, &str)] = &[
        ("Samantha", "Саманта"),
        ("Bangtail", "Бангтейл"),
        ("Sammy", "Сэмми"),
        ("Emile", "Эмиль"),
    ];

    let mut localized = String::with_capacity(text.len());
    let mut cursor = 0;
    let mut changed = false;
    while cursor < text.len() {
        const EMILE_PLACEHOLDER: &str = "[emile.name]";
        if text
            .get(cursor..cursor + EMILE_PLACEHOLDER.len())
            .is_some_and(|value| value.eq_ignore_ascii_case(EMILE_PLACEHOLDER))
        {
            localized.push_str("Эмиль");
            cursor += EMILE_PLACEHOLDER.len();
            changed = true;
            continue;
        }

        if text[cursor..].starts_with('{') {
            if let Some(markup_end) = text[cursor..].find('}') {
                let end = cursor + markup_end + 1;
                localized.push_str(&text[cursor..end]);
                cursor = end;
                continue;
            }
        }

        if text[cursor..].starts_with('[') {
            if let Some(placeholder_end) = text[cursor..].find(']') {
                let end = cursor + placeholder_end + 1;
                localized.push_str(&text[cursor..end]);
                cursor = end;
                continue;
            }
        }

        let previous_is_word = text[..cursor]
            .chars()
            .next_back()
            .is_some_and(char::is_alphanumeric);
        let name_match = NAMES.iter().find_map(|(source, target)| {
            let end = cursor.checked_add(source.len())?;
            let candidate = text.get(cursor..end)?;
            let next_is_word = text[end..]
                .chars()
                .next()
                .is_some_and(char::is_alphanumeric);
            (candidate.eq_ignore_ascii_case(source) && !previous_is_word && !next_is_word)
                .then_some((end, *source, *target))
        });

        if let Some((end, source, target)) = name_match {
            if source == &text[cursor..end] && text[cursor..end].chars().all(char::is_uppercase) {
                localized.push_str(&target.to_uppercase());
            } else {
                localized.push_str(target);
            }
            cursor = end;
            changed = true;
        } else {
            let character = text[cursor..].chars().next()?;
            localized.push(character);
            cursor += character.len_utf8();
        }
    }

    changed.then_some(localized)
}

fn translate_approved_runtime_value(
    translations: &std::collections::HashMap<String, String>,
    text: &str,
) -> Option<String> {
    for (source_template, value_kind) in APPROVED_FIXER_RUNTIME_TEMPLATES {
        let Some(template_translation) = translations.get(*source_template) else {
            continue;
        };
        let placeholder_start = source_template.find('[')?;
        let placeholder_end = source_template[placeholder_start..].find(']')? + placeholder_start;
        let placeholder = &source_template[placeholder_start..=placeholder_end];
        let prefix = &source_template[..placeholder_start];
        let suffix = &source_template[placeholder_end + 1..];
        if !text.starts_with(prefix)
            || !text.ends_with(suffix)
            || text.len() < prefix.len() + suffix.len()
        {
            continue;
        }
        let value = &text[prefix.len()..text.len() - suffix.len()];
        if value.is_empty() || template_translation.matches(placeholder).count() != 1 {
            continue;
        }

        match value_kind {
            ApprovedRuntimeValue::Boolean => {
                let state = match value {
                    "True" => "да",
                    "False" => "нет",
                    _ => continue,
                };
                let label = template_translation.strip_suffix(placeholder)?.trim_end();
                return Some(format!("{label}: {state}"));
            }
            ApprovedRuntimeValue::Number | ApprovedRuntimeValue::NumberOfDays => {
                if value.len() > 3 || !value.bytes().all(|byte| byte.is_ascii_digit()) {
                    continue;
                }
                let number = value.parse::<u16>().ok()?;
                let interpolated = template_translation.replacen(placeholder, value, 1);
                if matches!(value_kind, ApprovedRuntimeValue::NumberOfDays) {
                    let day_form = russian_day_form(number);
                    if let Some(prefix) = interpolated.strip_suffix(" дней") {
                        return Some(format!("{prefix} {day_form}"));
                    }
                }
                return Some(interpolated);
            }
        }
    }
    None
}

fn russian_day_form(number: u16) -> &'static str {
    let last_two = number % 100;
    if (11..=14).contains(&last_two) {
        "дней"
    } else {
        match number % 10 {
            1 => "день",
            2..=4 => "дня",
            _ => "дней",
        }
    }
}

fn is_signed_integer(value: &str) -> bool {
    let digits = value
        .strip_prefix('-')
        .or_else(|| value.strip_prefix('+'))
        .unwrap_or(value);
    !digits.is_empty() && digits.bytes().all(|byte| byte.is_ascii_digit())
}

fn is_signed_number(value: &str) -> bool {
    if is_signed_integer(value) {
        return true;
    }
    let digits = value
        .strip_prefix('-')
        .or_else(|| value.strip_prefix('+'))
        .unwrap_or(value);
    let Some((whole, fraction)) = digits.split_once('.') else {
        return false;
    };
    !fraction.is_empty()
        && whole.bytes().all(|byte| byte.is_ascii_digit())
        && !whole.is_empty()
        && fraction.bytes().all(|byte| byte.is_ascii_digit())
}

fn localize_approved_debug_stat(text: &str) -> Option<String> {
    if let Some(rest) = text.strip_prefix("Mood min(") {
        if let Some((minimum, rest)) = rest.split_once("), add(") {
            if let Some((change, allure)) = rest.split_once("), Allure add(") {
                if let Some(allure) = allure.strip_suffix(')') {
                    if [minimum, change, allure]
                        .iter()
                        .all(|value| is_signed_integer(value))
                    {
                        return Some(format!(
                            "Настроение: минимум {minimum}, изменение {change}; привлекательность: {allure}"
                        ));
                    }
                }
            }
        }
    }

    let (source_stat, source_operations) = text.split_once(' ')?;
    let translated_stat = match source_stat {
        "Desire" => "Желание",
        "Tired" => "Усталость",
        "Mood" => "Настроение",
        "Confidence" => "Уверенность",
        "Fitness" => "Форма",
        "Int" => "Интеллект",
        "Allure" => "Привлекательность",
        "Fertility" => "Фертильность",
        _ => return None,
    };
    let operations = source_operations.trim().trim_end_matches(',').trim_end();
    if operations.is_empty() {
        return None;
    }

    let mut translated_operations = Vec::new();
    for operation in operations.split(", ") {
        let (name, value) = operation.split_once('(')?;
        let value = value.strip_suffix(')')?;
        if operation.matches('(').count() != 1
            || operation.matches(')').count() != 1
            || !is_signed_number(value)
        {
            return None;
        }
        let localized_value = value.replace('.', ",");
        let translated_operation = match name {
            "min" => format!("минимум {localized_value}"),
            "max" => format!("максимум {localized_value}"),
            "add" => format!("изменение {localized_value}"),
            "multi" => format!("множитель ×{localized_value}"),
            "multineg" => format!("отрицательный множитель ×{localized_value}"),
            _ => return None,
        };
        translated_operations.push(translated_operation);
    }

    if source_stat == "Allure" && translated_operations.len() == 1 {
        let value = text.strip_prefix("Allure add(")?.strip_suffix(")")?;
        return Some(format!("Привлекательность: {}", value.replace('.', ",")));
    }
    if source_stat == "Fertility" && translated_operations.len() == 1 {
        let value = text.strip_prefix("Fertility multi(")?.strip_suffix(")")?;
        return Some(format!(
            "Множитель фертильности: {}",
            value.replace('.', ",")
        ));
    }

    Some(format!(
        "{translated_stat}: {}",
        translated_operations.join(", ")
    ))
}

fn localize_file_time(text: &str) -> Option<String> {
    let trimmed = text.trim();
    let leading_whitespace = &text[..text.len() - text.trim_start().len()];
    let trailing_whitespace = &text[text.trim_end().len()..];
    let normalized = trimmed.split_whitespace().collect::<Vec<_>>().join(" ");
    let normalized = normalized
        .strip_prefix("{#file_time}")
        .unwrap_or(&normalized)
        .trim_start();

    let localized = if let Some((weekday, remainder)) = normalized.split_once(", ") {
        if let Some(weekday_ru) = localize_file_weekday(weekday) {
            format!("{weekday_ru}, {}", localize_file_date_time(remainder)?)
        } else {
            localize_file_date_time(normalized)?
        }
    } else if let Some(weekday) = normalized.strip_suffix(',') {
        format!("{},", localize_file_weekday(weekday)?)
    } else {
        localize_file_date_time(normalized)?
    };

    Some(format!(
        "{leading_whitespace}{localized}{trailing_whitespace}"
    ))
}

fn localize_file_date_time(text: &str) -> Option<String> {
    let (date, time) = text.rsplit_once(", ")?;
    let (month, remainder) = date.split_once(' ')?;
    let (day, year) = remainder.split_once(' ')?;

    if year.len() != 4 || !year.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    if day.len() != 2
        || !day.bytes().all(|byte| byte.is_ascii_digit())
        || !(1..=31).contains(&day.parse::<u8>().ok()?)
    {
        return None;
    }
    let (hour, minute) = time.split_once(':')?;
    if time.matches(':').count() != 1
        || hour.len() != 2
        || minute.len() != 2
        || !hour.bytes().all(|byte| byte.is_ascii_digit())
        || !minute.bytes().all(|byte| byte.is_ascii_digit())
        || !(0..=23).contains(&hour.parse::<u8>().ok()?)
        || !(0..=59).contains(&minute.parse::<u8>().ok()?)
    {
        return None;
    }

    let month_ru = match month {
        "January" => "января",
        "February" => "февраля",
        "March" => "марта",
        "April" => "апреля",
        "May" => "мая",
        "June" => "июня",
        "July" => "июля",
        "August" => "августа",
        "September" => "сентября",
        "October" => "октября",
        "November" => "ноября",
        "December" => "декабря",
        _ => return None,
    };

    Some(format!("{day} {month_ru} {year}, {hour}:{minute}"))
}

fn localize_file_weekday(weekday: &str) -> Option<&'static str> {
    Some(match weekday {
        "Monday" => "Понедельник",
        "Tuesday" => "Вторник",
        "Wednesday" => "Среда",
        "Thursday" => "Четверг",
        "Friday" => "Пятница",
        "Saturday" => "Суббота",
        "Sunday" => "Воскресенье",
        _ => return None,
    })
}

fn localize_game_calendar(text: &str) -> Option<String> {
    let parts = text.split_whitespace().collect::<Vec<_>>();
    let (time, weekday, day, season) = match parts.as_slice() {
        [weekday, day, season] => (None, *weekday, *day, *season),
        [time, weekday, day, season] => (Some(*time), *weekday, *day, *season),
        _ => return None,
    };

    if let Some(time) = time {
        if let Some((hour, minute)) = time.split_once(':') {
            if time.matches(':').count() != 1
                || hour.len() != 2
                || minute.len() != 2
                || !hour.bytes().all(|byte| byte.is_ascii_digit())
                || !minute.bytes().all(|byte| byte.is_ascii_digit())
                || !(0..=23).contains(&hour.parse::<u8>().ok()?)
                || !(0..=59).contains(&minute.parse::<u8>().ok()?)
            {
                return None;
            }
        } else if time.len() != 2
            || !time.bytes().all(|byte| byte.is_ascii_digit())
            || !(0..=59).contains(&time.parse::<u8>().ok()?)
        {
            // The Fixer's HUD renders hour, colon, and minutes/date in three
            // separate Text displayables. This is the minutes/date portion.
            return None;
        }
    }

    if day.is_empty()
        || day.len() > 2
        || !day.bytes().all(|byte| byte.is_ascii_digit())
        || !(1..=31).contains(&day.parse::<u8>().ok()?)
    {
        return None;
    }

    let weekday_ru = match weekday {
        "Monday" => "Пн",
        "Tuesday" => "Вт",
        "Wednesday" => "Ср",
        "Thursday" => "Чт",
        "Friday" => "Пт",
        "Saturday" => "Сб",
        "Sunday" => "Вс",
        _ => return None,
    };
    // The Fixer's HUD treats each season as a month label and displays only
    // the numeric day. Keep that compact structure in Russian so the label
    // fits its fixed 640px frame at the game's 42px font size.
    let season_ru = match season {
        "Spring" => "Весна",
        "Summer" => "Лето",
        "Autumn" | "Fall" => "Осень",
        "Winter" => "Зима",
        _ => return None,
    };

    let date = format!("{weekday_ru}, {day} {season_ru}");
    Some(match time {
        Some(time) if time.contains(':') => format!("{time} {date}"),
        Some(minutes) => format!("{minutes} {date}"),
        None => date,
    })
}

impl ProviderHandle {
    pub fn stop(&self) {
        self.stop_signal.store(true, Ordering::Release);
        #[cfg(windows)]
        {
            // Connect once to wake a blocking ConnectNamedPipe call. Once
            // connected, the client loop observes stop_signal while polling
            // for input and then zeroizes secrets.
            if let Ok(pipe) = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&self.pipe_name)
            {
                drop(pipe);
            }
        }
    }
}

#[derive(Deserialize)]
pub struct ProviderGrantResponse {
    pub provider_session_token: String,
    pub provider_artifact: ProviderArtifact,
}

#[derive(Deserialize)]
struct InstallationResponse {
    pub installation: InstallationRecord,
}

#[derive(Deserialize)]
pub struct InstallationRecord {
    pub id: String,
}

#[derive(Deserialize)]
pub struct GameIdentityResponse {
    pub game_id: String,
    pub identity_rules: GameIdentityRules,
}

#[derive(Clone, Default, Deserialize)]
pub struct GameIdentityRules {
    #[serde(default)]
    pub executable_names: Vec<String>,
    #[serde(default)]
    pub required_files: Vec<String>,
}

#[derive(Deserialize)]
pub struct LaunchIdentityResponse {
    pub game_id: String,
    pub game_version: String,
    pub identity_rules: GameIdentityRules,
}

pub(crate) fn is_allowed_api_url(url: &str) -> bool {
    let url = url.trim_end_matches('/');
    if url.is_empty() || url.contains(['\r', '\n']) {
        return false;
    }
    let (scheme, authority) = if let Some(value) = url.strip_prefix("https://") {
        ("https", value.split('/').next().unwrap_or_default())
    } else if let Some(value) = url.strip_prefix("http://") {
        ("http", value.split('/').next().unwrap_or_default())
    } else {
        return false;
    };
    if authority.is_empty() || authority.contains('@') {
        return false;
    }
    if scheme == "https" {
        return true;
    }
    if !cfg!(debug_assertions) {
        return false;
    }
    let host = authority
        .rsplit_once(':')
        .map(|(host, _port)| host)
        .unwrap_or(authority)
        .trim_matches(['[', ']']);
    matches!(host, "127.0.0.1" | "localhost" | "::1")
}

pub(crate) fn is_safe_path_segment(value: &str) -> bool {
    !value.is_empty()
        && value != "."
        && value != ".."
        && value.len() <= 256
        && !value.chars().any(char::is_whitespace)
        && !value.contains(['/', '\\', '?', '#', '%', '\0', '\r', '\n'])
}

pub fn fetch_provider_grant(
    api_base_url: &str,
    access_token: &str,
    launch_session_id: &str,
) -> Result<ProviderGrantResponse, String> {
    if !is_allowed_api_url(api_base_url)
        || access_token.trim().is_empty()
        || access_token.contains(['\r', '\n'])
        || !is_safe_path_segment(launch_session_id)
    {
        return Err("provider artifact request is invalid".to_string());
    }
    let url = format!(
        "{}/launch-sessions/{}/provider-grant",
        api_base_url.trim_end_matches('/'),
        launch_session_id
    );
    ureq::post(&url)
        .timeout(CONTROL_REQUEST_TIMEOUT)
        .set("Authorization", &format!("Bearer {access_token}"))
        .set("X-LumaTL-Native", "1")
        .call()
        .map_err(|error| format!("could not download translation artifact: {error}"))?
        .into_json::<ProviderGrantResponse>()
        .map_err(|error| format!("could not decode translation artifact: {error}"))
}

pub fn register_installation(
    api_base_url: &str,
    access_token: &str,
    game_id: &str,
    device_id: &str,
    path: &str,
    executable_path: &str,
    detected_version: &str,
    fingerprint: &str,
) -> Result<InstallationRecord, String> {
    if !is_allowed_api_url(api_base_url)
        || access_token.trim().is_empty()
        || access_token.contains(['\r', '\n'])
        || !is_safe_path_segment(game_id)
        || !is_safe_path_segment(device_id)
        || path.trim().is_empty()
        || executable_path.trim().is_empty()
        || detected_version.trim().is_empty()
        || fingerprint.trim().is_empty()
        || path.contains('\0')
        || executable_path.contains('\0')
        || detected_version.contains(['\r', '\n'])
        || fingerprint.contains(['\r', '\n'])
    {
        return Err("installation registration request is invalid".to_string());
    }
    let url = format!(
        "{}/games/{}/installations",
        api_base_url.trim_end_matches('/'),
        game_id
    );
    ureq::post(&url)
        .timeout(CONTROL_REQUEST_TIMEOUT)
        .set("Authorization", &format!("Bearer {access_token}"))
        .set("X-LumaTL-Native", "1")
        .send_json(serde_json::json!({
            "device_id": device_id,
            "path": path,
            "executable_path": executable_path,
            "detected_version": detected_version,
            "fingerprint": fingerprint,
        }))
        .map_err(|error| format!("could not register game installation: {error}"))?
        .into_json::<InstallationResponse>()
        .map(|response| response.installation)
        .map_err(|error| format!("could not decode installation registration: {error}"))
}

pub fn fetch_game_identity(
    api_base_url: &str,
    access_token: &str,
    game_id: &str,
) -> Result<GameIdentityResponse, String> {
    if !is_allowed_api_url(api_base_url)
        || access_token.trim().is_empty()
        || access_token.contains(['\r', '\n'])
        || !is_safe_path_segment(game_id)
    {
        return Err("game identity request is invalid".to_string());
    }
    let url = format!(
        "{}/games/{}/identity",
        api_base_url.trim_end_matches('/'),
        game_id
    );
    ureq::get(&url)
        .timeout(CONTROL_REQUEST_TIMEOUT)
        .set("Authorization", &format!("Bearer {access_token}"))
        .set("X-LumaTL-Native", "1")
        .call()
        .map_err(|error| format!("could not fetch game identity rules: {error}"))?
        .into_json::<GameIdentityResponse>()
        .map_err(|error| format!("could not decode game identity rules: {error}"))
}

pub fn fetch_launch_identity(
    api_base_url: &str,
    access_token: &str,
    launch_session_id: &str,
) -> Result<LaunchIdentityResponse, String> {
    if !is_allowed_api_url(api_base_url)
        || access_token.trim().is_empty()
        || access_token.contains(['\r', '\n'])
        || !is_safe_path_segment(launch_session_id)
    {
        return Err("launch identity request is invalid".to_string());
    }
    let url = format!(
        "{}/launch-sessions/{}/identity",
        api_base_url.trim_end_matches('/'),
        launch_session_id
    );
    ureq::get(&url)
        .timeout(CONTROL_REQUEST_TIMEOUT)
        .set("Authorization", &format!("Bearer {access_token}"))
        .set("X-LumaTL-Native", "1")
        .call()
        .map_err(|error| format!("could not fetch launch identity rules: {error}"))?
        .into_json::<LaunchIdentityResponse>()
        .map_err(|error| format!("could not decode launch identity rules: {error}"))
}

pub fn post_launch_event(
    api_base_url: &str,
    access_token: &str,
    launch_session_id: &str,
    stage: &str,
    provider_session_token: Option<&str>,
) -> bool {
    if !is_allowed_api_url(api_base_url)
        || access_token.trim().is_empty()
        || access_token.contains(['\r', '\n'])
        || !is_safe_path_segment(launch_session_id)
        || stage.is_empty()
        || stage.len() > 64
        || stage.contains(['\r', '\n'])
        || provider_session_token
            .is_some_and(|token| token.trim().is_empty() || token.contains(['\r', '\n']))
    {
        return false;
    }
    let url = format!(
        "{}/launch-sessions/{}/events",
        api_base_url.trim_end_matches('/'),
        launch_session_id
    );
    let request = ureq::post(&url)
        .timeout(EVENT_REQUEST_TIMEOUT)
        .set("Authorization", &format!("Bearer {access_token}"))
        .set(
            "X-LumaTL-Provider-Token",
            provider_session_token.unwrap_or_default(),
        );
    request
        .send_json(serde_json::json!({ "stage": stage }))
        .is_ok()
}

#[cfg(test)]
mod tests {
    use super::{
        add_normalized_translation_aliases, is_allowed_api_url, is_safe_path_segment,
        qa_visible_ui_label_index, translated_text, QA_VISIBLE_UI_LABELS,
    };
    use std::collections::HashMap;
    use zeroize::Zeroizing;

    #[test]
    fn accepts_https_and_debug_loopback_only() {
        assert!(is_allowed_api_url("https://api.example.com"));
        assert!(is_allowed_api_url("https://api.example.com/"));
        if cfg!(debug_assertions) {
            assert!(is_allowed_api_url("http://127.0.0.1:4317"));
            assert!(is_allowed_api_url("http://localhost:4317"));
        } else {
            assert!(!is_allowed_api_url("http://127.0.0.1:4317"));
        }
        assert!(!is_allowed_api_url("http://api.example.com"));
        assert!(!is_allowed_api_url("https://api.example.com\r\nx"));
    }

    #[test]
    fn rejects_session_path_injection() {
        assert!(is_safe_path_segment("launch-123"));
        assert!(!is_safe_path_segment(""));
        assert!(!is_safe_path_segment("launch/other"));
        assert!(!is_safe_path_segment("launch?query"));
        assert!(!is_safe_path_segment("launch%2Fother"));
        assert!(!is_safe_path_segment(".."));
        assert!(!is_safe_path_segment("launch id"));
    }

    #[test]
    fn identifies_only_exact_whitelisted_ui_requests_after_renpy_markup() {
        let marked_up_label =
            "Toggles assistive {a=https://www.renpy.org/l/voicing}self-voicing{/a}.";
        let index = qa_visible_ui_label_index(marked_up_label).expect("known UI label");
        assert_eq!(
            QA_VISIBLE_UI_LABELS[index],
            "Toggles assistive self-voicing."
        );
        assert!(qa_visible_ui_label_index("Some unrelated text containing ACTION").is_none());
        assert!(qa_visible_ui_label_index("action").is_none());
    }

    #[test]
    fn translates_exact_thefixer_ui_labels_and_keeps_package_translations_authoritative() {
        let translations = HashMap::new();
        for (source, expected) in [
            ("MAP", "КАРТА"),
            ("Map", "КАРТА"),
            ("ACTION", "ДЕЙСТВИЕ"),
            ("Action", "ДЕЙСТВИЕ"),
            ("QUEST LOG", "ЗАДАНИЯ"),
            ("Quest Log", "ЗАДАНИЯ"),
            ("Questlog", "ЗАДАНИЯ"),
            ("QUESTLOG", "ЗАДАНИЯ"),
            ("Objectives", "ЦЕЛИ"),
            ("OBJECTIVES", "ЦЕЛИ"),
            ("Stats", "СТАТЫ"),
            ("STATS", "СТАТЫ"),
            ("NEW GAME", "НОВАЯ ИГРА"),
            ("New Game", "НОВАЯ ИГРА"),
            ("New game", "НОВАЯ ИГРА"),
            ("LOAD GAME", "ЗАГРУЗИТЬ"),
            ("Load Game", "ЗАГРУЗИТЬ"),
            ("Load game", "ЗАГРУЗИТЬ"),
            ("OPTIONS", "НАСТРОЙКИ"),
            ("Options", "НАСТРОЙКИ"),
            ("CONTROLS", "УПРАВЛЕНИЕ"),
            ("Controls", "УПРАВЛЕНИЕ"),
            ("PATREON", "Patreon"),
            ("Patreon", "Patreon"),
            ("SAVE GAME", "СОХРАНИТЬ"),
            ("Save Game", "СОХРАНИТЬ"),
            ("QUIT GAME", "ВЫЙТИ"),
            ("Quit Game", "ВЫЙТИ"),
            ("Quit game", "ВЫЙТИ"),
            ("MAIN MENU", "В МЕНЮ"),
            ("Main Menu", "В МЕНЮ"),
            ("HISTORY", "ИСТОРИЯ"),
            ("History", "ИСТОРИЯ"),
            ("END REPLAY", "ЗАКОНЧИТЬ ПОВТОР"),
            ("End Replay", "ЗАКОНЧИТЬ ПОВТОР"),
            ("My diary", "МОЙ ДНЕВНИК"),
            ("MY DIARY", "МОЙ ДНЕВНИК"),
            ("DIARY", "ДНЕВНИК"),
            ("Diary", "ДНЕВНИК"),
            ("PEOPLE", "ЛЮДИ"),
            ("People", "ЛЮДИ"),
            ("PROFILE", "ПРОФИЛЬ"),
            ("Profile", "ПРОФИЛЬ"),
            ("INVENTORY", "ИНВЕНТАРЬ"),
            ("Inventory", "ИНВЕНТАРЬ"),
            ("CONSUMABLES", "РАСХОДНИКИ"),
            ("Consumables", "РАСХОДНИКИ"),
            ("JUNK", "ХЛАМ"),
            ("Junk", "ХЛАМ"),
            ("CLOTH SCRAPS", "ОБРЫВКИ ТКАНИ"),
            ("Cloth scraps", "ОБРЫВКИ ТКАНИ"),
            ("My personal diary", "Мой личный дневник"),
            ("She is my sister.", "Она моя сестра."),
            (
                "Junk and scrap I have managed to collect and can probably sell on.",
                "Хлам и обломки, которые я собрала и, возможно, смогу продать."
            ),
            ("Location - Common room", "Место: общая комната"),
            ("Back", "Назад"),
            ("BACK", "НАЗАД"),
            ("Impregnante", "Оплодотворить"),
            ("Emile?", "Эмиль?"),
            ("Mouse Wheel Up", "Колесо мыши вверх"),
            (
                "Click Rollback Side",
                "Нажатие боковой кнопки — откат"
            ),
            ("Slum row", "Трущобная улица"),
            ("Slum still", "Винокурня в трущобах"),
            ("Empty Slot.", "Пустой слот."),
            ("EMPTY SLOT.", "ПУСТОЙ СЛОТ."),
            (
                "Toggles assistive self-voicing.",
                "Переключает голосовое сопровождение."
            ),
            (
                "Toggles assistive {a=https://www.renpy.org/l/voicing}self-voicing{/a}.",
                "Переключает {a=https://www.renpy.org/l/voicing}голосовое сопровождение{/a}."
            ),
            (
                "V Toggles assistive self-voicing.",
                "V Переключает голосовое сопровождение."
            ),
            (
                "V Toggles assistive {a=https://www.renpy.org/l/voicing}self-voicing{/a}.",
                "V Переключает {a=https://www.renpy.org/l/voicing}голосовое сопровождение{/a}."
            ),
            (
                "Are you sure you want to quit?",
                "Вы уверены, что хотите выйти из игры?"
            ),
            (
                "Are you sure you want to return to the main menu? This will lose unsaved progress.",
                "Вы уверены, что хотите вернуться в главное меню? Несохранённый прогресс будет потерян."
            ),
            (
                "Are you sure you want to return to the main menu?",
                "Вы уверены, что хотите вернуться в главное меню?"
            ),
            (
                "This will lose unsaved progress.",
                "Несохранённый прогресс будет потерян."
            ),
            (
                "I am Samantha Bangtail. After fleeing my home city with my sister Emile, We were in a serious car accident and fled some lunatics chasing us.",
                "Я Саманта Бангтейл. После того как мы с сестрой Эмиль бежали из родного города, мы попали в серьёзную аварию и спасались от преследовавших нас безумцев."
            ),
            (
                "Despite me and Emile being good friends, she still keeps a lot to herself.",
                "Хотя мы с ней хорошо дружим, она всё равно многое держит при себе."
            ),
            ("SMOKED A ROLL-UP", "ВЫКУРИЛА САМОКРУТКУ"),
            ("New town, new life", "Новый город, новая жизнь"),
        ] {
            assert_eq!(translated_text(&translations, source).as_ref(), expected);
        }

        assert_eq!(
            translated_text(
                &translations,
                "An unrelated action appears in this sentence."
            )
            .as_ref(),
            "An unrelated action appears in this sentence."
        );
        assert_eq!(
            translated_text(
                &translations,
                "YOU HAVE RECEIVED \"LOST AND ALONE\"\nDIARY ENTRY NEW TOWN, NEW LIFE ADDED"
            )
            .as_ref(),
            "ПОЛУЧЕНА ЗАПИСЬ В ДНЕВНИКЕ «ПОТЕРЯННАЯ И ОДИНОКАЯ»; ДОБАВЛЕНА ЗАПИСЬ «НОВЫЙ ГОРОД, НОВАЯ ЖИЗНЬ»"
        );

        let package_translation = HashMap::from([(
            "A unique package phrase".to_string(),
            "Перевод из пакета".to_string(),
        )]);
        assert_eq!(
            translated_text(&package_translation, "A unique package phrase").as_ref(),
            "Перевод из пакета"
        );
        let long_menu_translations = HashMap::from([
            ("Load Game".to_string(), "ЗАГРУЗИТЬ ИГРУ".to_string()),
            ("Save Game".to_string(), "СОХРАНИТЬ ИГРУ".to_string()),
            ("Quit Game".to_string(), "ВЫЙТИ ИЗ ИГРЫ".to_string()),
            ("Main Menu".to_string(), "ГЛАВНОЕ МЕНЮ".to_string()),
        ]);
        for (source, expected) in [
            ("Load Game", "ЗАГРУЗИТЬ"),
            ("Save Game", "СОХРАНИТЬ"),
            ("Quit Game", "ВЫЙТИ"),
            ("Main Menu", "В МЕНЮ"),
        ] {
            assert_eq!(
                translated_text(&long_menu_translations, source).as_ref(),
                expected
            );
        }
        let mismatched_case_translations = HashMap::from([
            ("Options".to_string(), "НАСТРОЙКИ".to_string()),
            ("Controls".to_string(), "УПРАВЛЕНИЕ".to_string()),
            ("My diary".to_string(), "Мой дневник".to_string()),
            ("Questlog".to_string(), "Журнал заданий".to_string()),
        ]);
        for (source, expected) in [
            ("Options", "НАСТРОЙКИ"),
            ("Controls", "УПРАВЛЕНИЕ"),
            ("My diary", "МОЙ ДНЕВНИК"),
            ("Questlog", "ЗАДАНИЯ"),
        ] {
            assert_eq!(
                translated_text(&mismatched_case_translations, source).as_ref(),
                expected
            );
        }
        let oversized_stats_heading =
            HashMap::from([("Stats".to_string(), "Статистика".to_string())]);
        assert_eq!(
            translated_text(&oversized_stats_heading, "Stats").as_ref(),
            "СТАТЫ"
        );
        let incorrect_back_translation = HashMap::from([("Back".to_string(), "Спина".to_string())]);
        assert_eq!(
            translated_text(&incorrect_back_translation, "Back").as_ref(),
            "Назад"
        );

        let untranslated_placeholders = HashMap::from([
            ("Empty Slot.".to_string(), "Empty Slot.".to_string()),
            (
                "Toggles assistive self-voicing.".to_string(),
                "Toggles assistive self-voicing.".to_string(),
            ),
        ]);
        assert_eq!(
            translated_text(&untranslated_placeholders, "Empty Slot.").as_ref(),
            "Пустой слот."
        );
        assert_eq!(
            translated_text(
                &HashMap::new(),
                "Despite me and Emile being good friends, she still keeps a lot to herself."
            )
            .as_ref(),
            "Хотя мы с ней хорошо дружим, она всё равно многое держит при себе."
        );
        assert_eq!(
            translated_text(
                &untranslated_placeholders,
                "Toggles assistive self-voicing."
            )
            .as_ref(),
            "Переключает голосовое сопровождение."
        );
    }

    #[test]
    fn matches_item_names_across_case_and_rejects_ambiguous_case_aliases() {
        let mut item_translations = HashMap::from([
            ("Reusable junk".to_string(), "Многоразовый хлам".to_string()),
            ("Cereal bar".to_string(), "Злаковый батончик".to_string()),
        ]);
        add_normalized_translation_aliases(&mut item_translations);
        assert_eq!(
            translated_text(&item_translations, "REUSABLE JUNK").as_ref(),
            "Многоразовый хлам"
        );
        assert_eq!(
            translated_text(&item_translations, "CEREAL BAR").as_ref(),
            "Злаковый батончик"
        );

        let conflicting_translations = HashMap::from([
            ("Map".to_string(), "Карта".to_string()),
            ("MAP".to_string(), "КАРТА".to_string()),
        ]);
        let mut conflicting_translations = conflicting_translations;
        add_normalized_translation_aliases(&mut conflicting_translations);
        assert_eq!(
            translated_text(&conflicting_translations, "mAp").as_ref(),
            "mAp"
        );
    }

    #[test]
    fn matches_translation_keys_across_whitespace_formatting() {
        let mut translations = HashMap::from([(
            "A line split\nacross lines".to_string(),
            "Строка разбита\nна строки".to_string(),
        )]);
        add_normalized_translation_aliases(&mut translations);

        assert_eq!(
            translated_text(&translations, "A line   split across\tlines").as_ref(),
            "Строка разбита\nна строки"
        );
        assert_eq!(
            translated_text(&translations, "A line split\nacross lines").as_ref(),
            "Строка разбита\nна строки"
        );
    }

    #[test]
    fn matches_and_preserves_thefixer_parenthetical_text_wrapper() {
        let mut translations = HashMap::from([(
            "No time. Gotta run!".to_string(),
            "Нет времени. Надо бежать!".to_string(),
        )]);
        add_normalized_translation_aliases(&mut translations);

        assert_eq!(
            translated_text(&translations, "(-No time. Gotta run!-)").as_ref(),
            "(-Нет времени. Надо бежать!-)"
        );
    }

    #[test]
    fn interpolates_only_numbered_pages_from_the_reviewed_template() {
        let translations = HashMap::from([("Page {}".to_string(), "Страница {}".to_string())]);

        assert_eq!(
            translated_text(&translations, "Page 1").as_ref(),
            "Страница 1"
        );
        assert_eq!(
            translated_text(&translations, "Page 12").as_ref(),
            "Страница 12"
        );
        assert_eq!(
            translated_text(&translations, "Page 1 of 3").as_ref(),
            "Page 1 of 3"
        );
        assert_eq!(
            translated_text(&translations, "Page one").as_ref(),
            "Page one"
        );
    }

    #[test]
    fn translates_only_approved_thefixer_runtime_values() {
        let translations = HashMap::from([
            (
                "Wardrobe restricted [wardrobe_restricted]".to_string(),
                "Гардероб ограничен [wardrobe_restricted]".to_string(),
            ),
            (
                "Pregnancy enabled [cheat_pregnancy_enabled]".to_string(),
                "Беременность включена [cheat_pregnancy_enabled]".to_string(),
            ),
            (
                "Danger days [danger_content]".to_string(),
                "Опасные дни [danger_content]".to_string(),
            ),
            (
                "Danger limit [danger_day_limit]".to_string(),
                "Лимит опасности [danger_day_limit]".to_string(),
            ),
            (
                "Cumflation [cheat_fetish_cumflation]".to_string(),
                "Кампфляция [cheat_fetish_cumflation]".to_string(),
            ),
            (
                "Preg fantasy [cheat_fetish_preg_fantasy]".to_string(),
                "Фантазия о беременности [cheat_fetish_preg_fantasy]".to_string(),
            ),
            (
                "Dance stage [school_dance_quest_show_count]".to_string(),
                "Танцевальная сцена [school_dance_quest_show_count]".to_string(),
            ),
            (
                "Pregnancy [global_pregnancy_length] days".to_string(),
                "Беременность [global_pregnancy_length] дней".to_string(),
            ),
        ]);

        assert_eq!(
            translated_text(&translations, "Wardrobe restricted True").as_ref(),
            "Гардероб ограничен: да"
        );
        assert_eq!(
            translated_text(&translations, "Pregnancy enabled False").as_ref(),
            "Беременность включена: нет"
        );
        assert_eq!(
            translated_text(&translations, "Danger days False").as_ref(),
            "Опасные дни: нет"
        );
        assert_eq!(
            translated_text(&translations, "Danger limit True").as_ref(),
            "Лимит опасности: да"
        );
        assert_eq!(
            translated_text(&translations, "Cumflation True").as_ref(),
            "Кампфляция: да"
        );
        assert_eq!(
            translated_text(&translations, "Preg fantasy False").as_ref(),
            "Фантазия о беременности: нет"
        );
        assert_eq!(
            translated_text(&translations, "Dance stage 0").as_ref(),
            "Танцевальная сцена 0"
        );

        for (days, expected) in [
            (1, "Беременность 1 день"),
            (2, "Беременность 2 дня"),
            (5, "Беременность 5 дней"),
            (11, "Беременность 11 дней"),
            (22, "Беременность 22 дня"),
            (101, "Беременность 101 день"),
        ] {
            assert_eq!(
                translated_text(&translations, &format!("Pregnancy {days} days")).as_ref(),
                expected
            );
        }
    }

    #[test]
    fn leaves_unapproved_runtime_values_unchanged() {
        let translations = HashMap::from([
            (
                "Wardrobe restricted [wardrobe_restricted]".to_string(),
                "Гардероб ограничен [wardrobe_restricted]".to_string(),
            ),
            (
                "Dance stage [school_dance_quest_show_count]".to_string(),
                "Танцевальная сцена [school_dance_quest_show_count]".to_string(),
            ),
        ]);

        assert_eq!(
            translated_text(&translations, "Wardrobe restricted Maybe").as_ref(),
            "Wardrobe restricted Maybe"
        );
        assert_eq!(
            translated_text(&translations, "Wardrobe restricted true").as_ref(),
            "Wardrobe restricted true"
        );
        assert_eq!(
            translated_text(&translations, "Dance stage 1000").as_ref(),
            "Dance stage 1000"
        );
        assert_eq!(
            translated_text(&translations, "Dance stage -1").as_ref(),
            "Dance stage -1"
        );
    }

    #[test]
    fn interpolates_only_the_reviewed_thefixer_character_bio_template() {
        let source = "I am [fname] [sname]. After fleeing my home city with my sister [emile.name], We were in a serious car accident and fled some lunatics chasing us.";
        let translations = HashMap::from([(
            source.to_string(),
            "Я [fname] [sname]. После бегства из родного города с моей сестрой [emile.name], мы попали в серьёзную аварию и убегали от каких-то безумцев, которые гнались за нами.".to_string(),
        )]);

        assert_eq!(
            translated_text(
                &translations,
                "I am Samantha Bangtail. After fleeing my home city with my sister Emile, We were in a serious car accident and fled some lunatics chasing us."
            )
            .as_ref(),
            "Я Саманта Бангтейл. После бегства из родного города с моей сестрой Эмиль, мы попали в серьёзную аварию и убегали от каких-то безумцев, которые гнались за нами."
        );
        assert_eq!(
            translated_text(
                &translations,
                "I am Samantha {b=bold}Bangtail{/b}. After fleeing my home city with my sister Emile, We were in a serious car accident and fled some lunatics chasing us."
            )
            .as_ref(),
            "Я Саманта {b=bold}Бангтейл{/b}. После бегства из родного города с моей сестрой Эмиль, мы попали в серьёзную аварию и убегали от каких-то безумцев, которые гнались за нами."
        );
    }

    #[test]
    fn translates_thefixer_debug_stat_samples_with_integer_and_decimal_values() {
        assert_eq!(
            translated_text(&HashMap::new(), "Allure add(25)").as_ref(),
            "Привлекательность: 25"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Fertility multi(2)").as_ref(),
            "Множитель фертильности: 2"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Mood min(-10), add(-5), Allure add(-500)").as_ref(),
            "Настроение: минимум -10, изменение -5; привлекательность: -500"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Allure add(2.5)").as_ref(),
            "Привлекательность: 2,5"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Mood multi(0.8),").as_ref(),
            "Настроение: множитель ×0,8"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Fitness multi(1.2),").as_ref(),
            "Форма: множитель ×1,2"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Fertility multi(true)").as_ref(),
            "Fertility multi(true)"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Mood min(-10), add(-5), Allure add(?)").as_ref(),
            "Mood min(-10), add(-5), Allure add(?)"
        );
    }

    #[test]
    fn localizes_thefixer_calendar_without_guessing_at_unknown_dates() {
        assert_eq!(
            translated_text(&HashMap::new(), "01:32 Sunday 23 Winter").as_ref(),
            "01:32 Вс, 23 Зима"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "42 Tuesday 18 Winter").as_ref(),
            "42 Вт, 18 Зима"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Sunday 23 Winter").as_ref(),
            "Вс, 23 Зима"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Friday 2 Autumn").as_ref(),
            "Пт, 2 Осень"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Sunday 32 Winter").as_ref(),
            "Sunday 32 Winter"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "25:61 Sunday 23 Winter").as_ref(),
            "25:61 Sunday 23 Winter"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Sunday 23 Frost").as_ref(),
            "Sunday 23 Frost"
        );
    }

    #[test]
    fn translates_dynamic_thefixer_objective_update_notifications() {
        let translations = HashMap::from([(
            "New town, new life".to_string(),
            "Новый город, новая жизнь".to_string(),
        )]);

        assert_eq!(
            translated_text(&translations, "New town, new life\" objectives updated").as_ref(),
            "Новый город, новая жизнь: Цели задания обновлены"
        );
        assert_eq!(
            translated_text(&translations, "\"NEW TOWN, NEW LIFE\" OBJECTIVES UPDATED").as_ref(),
            "«НОВЫЙ ГОРОД, НОВАЯ ЖИЗНЬ»: ЦЕЛИ ЗАДАНИЯ ОБНОВЛЕНЫ"
        );
        assert_eq!(
            translated_text(&translations, "An objective was updated.").as_ref(),
            "An objective was updated."
        );
    }

    #[test]
    fn localizes_only_complete_english_save_timestamps() {
        assert_eq!(
            translated_text(&HashMap::new(), "Wednesday, September 09 2026, 13:02").as_ref(),
            "Среда, 09 сентября 2026, 13:02"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Sunday, October 18 2026, 06:12").as_ref(),
            "Воскресенье, 18 октября 2026, 06:12"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Sunday, October\n18 2026, 06:12").as_ref(),
            "Воскресенье, 18 октября 2026, 06:12"
        );
        assert_eq!(
            translated_text(
                &HashMap::new(),
                "{#file_time}Wednesday, September\n09 2026, 13:02"
            )
            .as_ref(),
            "Среда, 09 сентября 2026, 13:02"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "September 09 2026, 13:02").as_ref(),
            "09 сентября 2026, 13:02"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Wednesday, ").as_ref(),
            "Среда, "
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Wednesday, September 9 2026, 13:02").as_ref(),
            "Wednesday, September 9 2026, 13:02"
        );
        assert_eq!(
            translated_text(&HashMap::new(), "Wednesday, September 09 2026, 25:02").as_ref(),
            "Wednesday, September 09 2026, 25:02"
        );
    }

    #[test]
    fn does_not_create_an_alias_when_normalized_sources_conflict() {
        let mut translations = HashMap::from([
            (
                "A line split\nacross lines".to_string(),
                "Первый вариант".to_string(),
            ),
            (
                "A line split across lines".to_string(),
                "Второй вариант".to_string(),
            ),
        ]);
        add_normalized_translation_aliases(&mut translations);

        assert_eq!(
            translated_text(&translations, "A line split\nacross lines").as_ref(),
            "Первый вариант"
        );
        assert_eq!(
            translated_text(&translations, "A line split across lines").as_ref(),
            "Второй вариант"
        );
        assert_eq!(
            translated_text(&translations, "A line   split across\tlines").as_ref(),
            "A line   split across\tlines"
        );
    }

    #[cfg(windows)]
    #[test]
    fn keeps_the_provider_alive_across_client_reconnects() {
        use aes_gcm::aead::{Aead, KeyInit};
        use aes_gcm::{Aes256Gcm, Nonce};
        use base64::engine::general_purpose::URL_SAFE_NO_PAD;
        use base64::Engine;
        use sha2::{Digest, Sha256};
        use std::fs::OpenOptions;
        use std::io::{BufRead, BufReader, Write};
        use std::thread::sleep;
        use std::time::Duration;

        let key = [3u8; 32];
        let nonce = [4u8; 12];
        let cipher = Aes256Gcm::new_from_slice(&key).unwrap();
        let encrypted = cipher
            .encrypt(Nonce::from_slice(&nonce), br#"{"hello":"world"}"#.as_ref())
            .unwrap();
        let ciphertext_len = encrypted.len() - 16;
        let ciphertext = &encrypted[..ciphertext_len];
        let artifact = super::ProviderArtifact {
            ciphertext_base64: URL_SAFE_NO_PAD.encode(ciphertext),
            key_base64: URL_SAFE_NO_PAD.encode(key),
            payload: super::ProviderPayload {
                algorithm: "aes-256-gcm".to_string(),
                nonce: URL_SAFE_NO_PAD.encode(nonce),
                auth_tag: URL_SAFE_NO_PAD.encode(&encrypted[ciphertext_len..]),
                ciphertext_sha256: format!("{:x}", Sha256::digest(ciphertext)),
                size: ciphertext.len(),
            },
        };
        let provider = super::start(
            Zeroizing::new("provider-reconnect-test".to_string()),
            artifact,
        )
        .unwrap();

        let connect = || {
            for _ in 0..50 {
                if let Ok(pipe) = OpenOptions::new()
                    .read(true)
                    .write(true)
                    .open(&provider.pipe_name)
                {
                    return pipe;
                }
                sleep(Duration::from_millis(20));
            }
            panic!("provider named pipe did not become available");
        };
        let handshake = |pipe: std::fs::File| {
            let mut pipe = BufReader::new(pipe);
            pipe.get_mut()
                .write_all(
                    br#"{"protocol":1,"type":"hello","session_token":"provider-reconnect-test"}
"#,
                )
                .unwrap();
            let mut line = String::new();
            pipe.read_line(&mut line).unwrap();
            assert!(line.contains(r#""type":"hello_ack""#));
            line.clear();
            pipe.read_line(&mut line).unwrap();
            assert!(line.contains(r#""type":"ready""#));
        };

        handshake(connect());
        handshake(connect());

        let mut shutdown = BufReader::new(connect());
        shutdown
            .get_mut()
            .write_all(
                br#"{"protocol":1,"type":"hello","session_token":"provider-reconnect-test"}
"#,
            )
            .unwrap();
        let mut line = String::new();
        shutdown.read_line(&mut line).unwrap();
        shutdown.read_line(&mut line).unwrap();
        shutdown
            .get_mut()
            .write_all(
                br#"{"protocol":1,"type":"shutdown","session_token":"provider-reconnect-test"}
"#,
            )
            .unwrap();
        line.clear();
        shutdown.read_line(&mut line).unwrap();
        assert!(line.contains(r#""type":"shutdown_ack""#));
        provider.stop();
    }

    #[cfg(windows)]
    #[test]
    fn stop_wakes_a_connected_idle_client() {
        use aes_gcm::aead::{Aead, KeyInit};
        use aes_gcm::{Aes256Gcm, Nonce};
        use base64::engine::general_purpose::URL_SAFE_NO_PAD;
        use base64::Engine;
        use sha2::{Digest, Sha256};
        use std::fs::OpenOptions;
        use std::io::{BufRead, BufReader, Write};
        use std::sync::mpsc::channel;
        use std::thread::sleep;
        use std::time::Duration;

        let key = [11u8; 32];
        let nonce = [12u8; 12];
        let cipher = Aes256Gcm::new_from_slice(&key).unwrap();
        let encrypted = cipher
            .encrypt(Nonce::from_slice(&nonce), br#"{"hello":"world"}"#.as_ref())
            .unwrap();
        let ciphertext_len = encrypted.len() - 16;
        let ciphertext = &encrypted[..ciphertext_len];
        let artifact = super::ProviderArtifact {
            ciphertext_base64: URL_SAFE_NO_PAD.encode(ciphertext),
            key_base64: URL_SAFE_NO_PAD.encode(key),
            payload: super::ProviderPayload {
                algorithm: "aes-256-gcm".to_string(),
                nonce: URL_SAFE_NO_PAD.encode(nonce),
                auth_tag: URL_SAFE_NO_PAD.encode(&encrypted[ciphertext_len..]),
                ciphertext_sha256: format!("{:x}", Sha256::digest(ciphertext)),
                size: ciphertext.len(),
            },
        };
        let provider = super::start(
            Zeroizing::new("provider-idle-stop-test".to_string()),
            artifact,
        )
        .unwrap();

        let mut pipe = None;
        for _ in 0..50 {
            if let Ok(candidate) = OpenOptions::new()
                .read(true)
                .write(true)
                .open(&provider.pipe_name)
            {
                pipe = Some(candidate);
                break;
            }
            sleep(Duration::from_millis(20));
        }
        let pipe = pipe.expect("provider named pipe did not become available");
        let mut pipe = BufReader::new(pipe);
        pipe.get_mut()
            .write_all(
                br#"{"protocol":1,"type":"hello","session_token":"provider-idle-stop-test"}
"#,
            )
            .unwrap();
        let mut line = String::new();
        pipe.read_line(&mut line).unwrap();
        line.clear();
        pipe.read_line(&mut line).unwrap();

        let (sender, receiver) = channel();
        std::thread::spawn(move || {
            let mut line = String::new();
            sender.send(pipe.read_line(&mut line)).unwrap();
        });

        provider.stop();
        assert!(
            receiver.recv_timeout(Duration::from_secs(2)).is_ok(),
            "provider stop did not wake the idle client"
        );
    }
}

#[cfg(windows)]
mod windows_provider {
    use super::{ProviderArtifact, ProviderHandle};
    use aes_gcm::aead::{Aead, KeyInit};
    use aes_gcm::{Aes256Gcm, Nonce};
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use base64::Engine;
    use serde_json::{json, Value};
    use sha2::{Digest, Sha256};
    use std::collections::HashMap;
    use std::ffi::OsStr;
    use std::iter::once;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::null_mut;
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };
    use std::thread;
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_PIPE_CONNECTED, HANDLE, INVALID_HANDLE_VALUE,
    };
    use windows_sys::Win32::Storage::FileSystem::{ReadFile, WriteFile, PIPE_ACCESS_DUPLEX};
    use windows_sys::Win32::System::Pipes::{
        ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PeekNamedPipe, PIPE_READMODE_BYTE,
        PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_WAIT,
    };
    use zeroize::{Zeroize, Zeroizing};

    const MAX_TEXT_BYTES: usize = 64 * 1024;
    const MAX_REQUEST_ID_BYTES: usize = 256;
    const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
    const PARTIAL_FRAME_TIMEOUT: Duration = Duration::from_secs(5);
    const PIPE_POLL_INTERVAL: Duration = Duration::from_millis(1);

    fn wide(value: &str) -> Vec<u16> {
        OsStr::new(value).encode_wide().chain(once(0)).collect()
    }

    fn read_frame(
        handle: HANDLE,
        stop_signal: &AtomicBool,
        handshake_deadline: Option<Instant>,
    ) -> Option<Zeroizing<String>> {
        let mut frame = Zeroizing::new(Vec::new());
        let mut partial_frame_deadline = None;
        loop {
            if stop_signal.load(Ordering::Acquire) {
                return None;
            }
            if frame.is_empty() {
                if handshake_deadline.is_some_and(|deadline| Instant::now() >= deadline) {
                    return None;
                }
            } else if partial_frame_deadline.is_some_and(|deadline| Instant::now() >= deadline) {
                return None;
            }

            let mut available = 0u32;
            let peek_ok = unsafe {
                PeekNamedPipe(
                    handle,
                    null_mut(),
                    0,
                    null_mut(),
                    &mut available,
                    null_mut(),
                )
            };
            if peek_ok == 0 {
                return None;
            }
            if available == 0 {
                thread::sleep(PIPE_POLL_INTERVAL);
                continue;
            }
            partial_frame_deadline.get_or_insert_with(|| Instant::now() + PARTIAL_FRAME_TIMEOUT);

            let mut byte = [0u8; 1];
            let mut read = 0u32;
            let ok = unsafe { ReadFile(handle, byte.as_mut_ptr(), 1, &mut read, null_mut()) };
            if ok == 0 || read == 0 {
                return None;
            }
            if byte[0] == b'\n' {
                return String::from_utf8(frame.to_vec()).ok().map(Zeroizing::new);
            }
            frame.push(byte[0]);
            if frame.len() > 1024 * 1024 {
                return None;
            }
        }
    }

    fn write_frame(handle: HANDLE, value: Value) -> bool {
        let mut value = value;
        let mut bytes = Zeroizing::new(match serde_json::to_vec(&value) {
            Ok(value) => value,
            Err(_) => {
                zeroize_json_value(&mut value);
                return false;
            }
        });
        zeroize_json_value(&mut value);
        bytes.push(b'\n');
        let mut offset = 0usize;
        while offset < bytes.len() {
            let remaining = (bytes.len() - offset).min(u32::MAX as usize);
            let mut written = 0u32;
            let ok = unsafe {
                WriteFile(
                    handle,
                    bytes[offset..].as_ptr(),
                    remaining as u32,
                    &mut written,
                    null_mut(),
                )
            };
            if ok == 0 || written == 0 || written as usize > remaining {
                return false;
            }
            offset += written as usize;
        }
        true
    }

    fn zeroize_json_value(value: &mut Value) {
        match value {
            Value::String(value) => value.zeroize(),
            Value::Array(values) => {
                for value in values {
                    zeroize_json_value(value);
                }
            }
            Value::Object(values) => {
                for value in values.values_mut() {
                    zeroize_json_value(value);
                }
            }
            Value::Null | Value::Bool(_) | Value::Number(_) => {}
        }
    }

    fn handle_client_value(
        handle: HANDLE,
        expected_token: &str,
        translations: &HashMap<String, String>,
        handshaken: &mut bool,
        value: &Value,
    ) -> Option<bool> {
        if value.get("protocol").and_then(Value::as_u64) != Some(1) {
            let _ = write_frame(
                handle,
                json!({ "protocol": 1, "type": "error", "code": "unsupported_protocol" }),
            );
            return None;
        }
        if value.get("session_token").and_then(Value::as_str) != Some(expected_token) {
            let _ = write_frame(
                handle,
                json!({ "protocol": 1, "type": "error", "code": "unauthorized" }),
            );
            return Some(false);
        }
        match value.get("type").and_then(Value::as_str) {
            Some("hello") => {
                if *handshaken {
                    let _ = write_frame(
                        handle,
                        json!({ "protocol": 1, "type": "error", "code": "duplicate_hello" }),
                    );
                    return Some(false);
                }
                *handshaken = true;
                if !write_frame(handle, json!({ "protocol": 1, "type": "hello_ack" })) {
                    return Some(false);
                }
                if !write_frame(handle, json!({ "protocol": 1, "type": "ready" })) {
                    return Some(false);
                }
            }
            Some("health") if !*handshaken => {
                let _ = write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "error", "code": "handshake_required" }),
                );
                return Some(false);
            }
            Some("translate") if !*handshaken => {
                let _ = write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "error", "code": "handshake_required" }),
                );
                return Some(false);
            }
            Some("shutdown") if !*handshaken => {
                let _ = write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "error", "code": "handshake_required" }),
                );
                return Some(false);
            }
            Some("health") => {
                if !write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "health", "status": "ok" }),
                ) {
                    return Some(false);
                }
            }
            Some("translate") => {
                let Some(text) = value.get("text").and_then(Value::as_str) else {
                    let _ = write_frame(
                        handle,
                        json!({ "protocol": 1, "type": "error", "code": "invalid_frame" }),
                    );
                    return None;
                };
                if text.len() > MAX_TEXT_BYTES {
                    let _ = write_frame(
                        handle,
                        json!({ "protocol": 1, "type": "error", "code": "invalid_frame" }),
                    );
                    return None;
                }
                let request_id = value
                    .get("request_id")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if request_id.len() > MAX_REQUEST_ID_BYTES {
                    let _ = write_frame(
                        handle,
                        json!({ "protocol": 1, "type": "error", "code": "invalid_frame" }),
                    );
                    return None;
                }
                let translated = crate::provider::translated_text(translations, text);
                #[cfg(test)]
                {
                    crate::provider::record_menu_label_request(text, translated.as_ref() != text);
                    crate::provider::record_visible_ui_request(text, translated.as_ref() != text);
                    crate::provider::record_file_time_observation(text, translated.as_ref());
                }
                #[cfg(test)]
                if translated.as_ref() != text {
                    crate::provider::TRANSLATION_MATCH_COUNT
                        .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                }
                if !write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "translation", "request_id": request_id, "text": translated.as_ref() }),
                ) {
                    return Some(false);
                }
            }
            Some("shutdown") => {
                let _ = write_frame(handle, json!({ "protocol": 1, "type": "shutdown_ack" }));
                return Some(true);
            }
            _ => {
                let _ = write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "error", "code": "invalid_frame" }),
                );
            }
        }
        None
    }

    fn handle_client(
        handle: HANDLE,
        expected_token: &str,
        translations: &HashMap<String, String>,
        stop_signal: &AtomicBool,
    ) -> bool {
        let mut handshaken = false;
        let handshake_deadline = Instant::now() + HANDSHAKE_TIMEOUT;
        loop {
            let deadline = (!handshaken).then_some(handshake_deadline);
            let Some(frame) = read_frame(handle, stop_signal, deadline) else {
                return stop_signal.load(Ordering::Acquire);
            };
            let Ok(mut value) = serde_json::from_str::<Value>(&frame) else {
                let _ = write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "error", "code": "invalid_frame" }),
                );
                continue;
            };
            let action = handle_client_value(
                handle,
                expected_token,
                translations,
                &mut handshaken,
                &value,
            );
            zeroize_json_value(&mut value);
            if let Some(should_stop) = action {
                return should_stop;
            }
        }
    }

    fn zeroize_translations(translations: &mut HashMap<String, String>) {
        for (mut key, mut value) in translations.drain() {
            key.zeroize();
            value.zeroize();
        }
    }

    fn decrypt_artifact(mut artifact: ProviderArtifact) -> Result<HashMap<String, String>, String> {
        let result = (|| {
            if artifact.payload.algorithm != "aes-256-gcm" {
                return Err("unsupported translation artifact algorithm".to_string());
            }
            let ciphertext = Zeroizing::new(
                URL_SAFE_NO_PAD
                    .decode(&artifact.ciphertext_base64)
                    .map_err(|_| "invalid translation ciphertext".to_string())?,
            );
            let key = Zeroizing::new(
                URL_SAFE_NO_PAD
                    .decode(&artifact.key_base64)
                    .map_err(|_| "invalid translation key".to_string())?,
            );
            let nonce = Zeroizing::new(
                URL_SAFE_NO_PAD
                    .decode(&artifact.payload.nonce)
                    .map_err(|_| "invalid translation nonce".to_string())?,
            );
            let auth_tag = Zeroizing::new(
                URL_SAFE_NO_PAD
                    .decode(&artifact.payload.auth_tag)
                    .map_err(|_| "invalid translation auth tag".to_string())?,
            );
            if key.len() != 32
                || nonce.len() != 12
                || auth_tag.len() != 16
                || artifact.payload.size != ciphertext.len()
            {
                return Err("invalid translation artifact dimensions".to_string());
            }
            let hash = format!("{:x}", Sha256::digest(&ciphertext));
            if hash != artifact.payload.ciphertext_sha256 {
                return Err("translation artifact hash mismatch".to_string());
            }
            let cipher = Aes256Gcm::new_from_slice(&key)
                .map_err(|_| "invalid translation key".to_string())?;
            let authenticated_ciphertext =
                Zeroizing::new([ciphertext.as_slice(), auth_tag.as_slice()].concat());
            let plaintext = Zeroizing::new(
                cipher
                    .decrypt(Nonce::from_slice(&nonce), authenticated_ciphertext.as_ref())
                    .map_err(|_| "translation artifact authentication failed".to_string())?,
            );
            serde_json::from_slice(&plaintext)
                .map_err(|_| "translation artifact payload is invalid".to_string())
        })();
        artifact.ciphertext_base64.zeroize();
        artifact.key_base64.zeroize();
        artifact.payload.algorithm.zeroize();
        artifact.payload.nonce.zeroize();
        artifact.payload.auth_tag.zeroize();
        artifact.payload.ciphertext_sha256.zeroize();
        result
    }

    pub fn start(
        session_token: Zeroizing<String>,
        artifact: ProviderArtifact,
        stop_signal: Arc<AtomicBool>,
    ) -> Result<ProviderHandle, String> {
        if session_token.trim().is_empty() {
            return Err("session token is required".to_string());
        }
        let translations = decrypt_artifact(artifact)?;
        let mut translations = translations;
        crate::provider::add_normalized_translation_aliases(&mut translations);
        let pipe_name = format!(r"\\.\pipe\lumatl-{}", uuid_seed(&session_token));
        let thread_pipe_name = pipe_name.clone();
        let thread_stop_signal = stop_signal.clone();
        thread::spawn(move || {
            let mut session_token = session_token;
            let mut translations = translations;
            loop {
                if thread_stop_signal.load(Ordering::Acquire) {
                    break;
                }
                let name = wide(&thread_pipe_name);
                let handle = unsafe {
                    CreateNamedPipeW(
                        name.as_ptr(),
                        PIPE_ACCESS_DUPLEX,
                        PIPE_TYPE_BYTE
                            | PIPE_READMODE_BYTE
                            | PIPE_WAIT
                            | PIPE_REJECT_REMOTE_CLIENTS,
                        1,
                        64 * 1024,
                        64 * 1024,
                        1000,
                        null_mut(),
                    )
                };
                if handle == INVALID_HANDLE_VALUE {
                    break;
                }
                let connected = unsafe {
                    ConnectNamedPipe(handle, null_mut()) != 0
                        || GetLastError() == ERROR_PIPE_CONNECTED
                };
                if connected {
                    let should_stop =
                        handle_client(handle, &session_token, &translations, &thread_stop_signal);
                    unsafe {
                        DisconnectNamedPipe(handle);
                        CloseHandle(handle);
                    }
                    if should_stop || thread_stop_signal.load(Ordering::Acquire) {
                        break;
                    }
                } else {
                    unsafe {
                        CloseHandle(handle);
                    }
                }
            }
            zeroize_translations(&mut translations);
            session_token.zeroize();
        });
        Ok(ProviderHandle {
            pipe_name,
            protocol: 1,
            stop_signal,
        })
    }

    fn uuid_seed(token: &str) -> String {
        use std::collections::hash_map::DefaultHasher;
        use std::hash::{Hash, Hasher};
        use std::time::{SystemTime, UNIX_EPOCH};
        let mut hasher = DefaultHasher::new();
        token.hash(&mut hasher);
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
            .hash(&mut hasher);
        format!("{:016x}", hasher.finish())
    }

    #[cfg(test)]
    mod zeroization_tests {
        use super::{zeroize_json_value, PIPE_POLL_INTERVAL};
        use serde_json::json;

        #[test]
        fn wipes_nested_protocol_strings() {
            let mut frame = json!({
                "session_token": "provider-secret",
                "text": "private source",
                "nested": ["private translation"],
                "protocol": 1,
            });

            zeroize_json_value(&mut frame);

            assert_eq!(frame["session_token"], "");
            assert_eq!(frame["text"], "");
            assert_eq!(frame["nested"][0], "");
            assert_eq!(frame["protocol"], 1);
        }

        #[test]
        fn provider_pipe_polling_is_responsive_for_synchronous_text_requests() {
            assert!(
                PIPE_POLL_INTERVAL <= std::time::Duration::from_millis(2),
                "provider pipe polling interval adds avoidable visible translation latency"
            );
        }
    }
}

#[cfg(not(windows))]
mod windows_provider {
    use super::{ProviderArtifact, ProviderHandle};
    use std::sync::{atomic::AtomicBool, Arc};

    pub fn start(
        _session_token: Zeroizing<String>,
        _artifact: ProviderArtifact,
        _stop_signal: Arc<AtomicBool>,
    ) -> Result<ProviderHandle, String> {
        Err("named pipe provider is supported by the Windows desktop build".to_string())
    }
}

pub fn start(
    session_token: Zeroizing<String>,
    artifact: ProviderArtifact,
) -> Result<ProviderHandle, String> {
    let stop_signal = Arc::new(AtomicBool::new(false));
    windows_provider::start(session_token, artifact, stop_signal)
}
