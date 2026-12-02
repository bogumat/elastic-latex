// Credentials are scoped to the normalized endpoint, including its API base path.
#[cfg(target_os = "macos")]
mod platform {
    use super::super::Result;
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };
    const SERVICE: &str = "dev.elastic.editor.llm";
    const ITEM_NOT_FOUND: i32 = -25300;
    pub fn read(account: &str) -> Result<Option<String>> {
        match get_generic_password(SERVICE, account) {
            Ok(bytes) => String::from_utf8(bytes)
                .map(Some)
                .map_err(|_| "Invalid key in Keychain.".into()),
            Err(e) if e.code() == ITEM_NOT_FOUND => Ok(None),
            Err(e) => Err(format!("Could not read the API key from Keychain ({e}).")),
        }
    }
    pub fn write(account: &str, key: Option<&str>) -> Result<()> {
        match key {
            Some(key) => set_generic_password(SERVICE, account, key.as_bytes()),
            None => match delete_generic_password(SERVICE, account) {
                Err(e) if e.code() == ITEM_NOT_FOUND => Ok(()),
                result => result,
            },
        }
        .map_err(|e| format!("Could not update Keychain ({e})."))
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::super::Result;
    pub fn read(_: &str) -> Result<Option<String>> {
        Ok(None)
    }
    pub fn write(_: &str, _: Option<&str>) -> Result<()> {
        Err("Key storage requires macOS Keychain.".into())
    }
}

pub(super) use platform::{read, write};
