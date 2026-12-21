use zeroize::Zeroizing;

// DPAPI runs under the current Windows user, never in machine-wide mode.
#[cfg(windows)]
pub fn transform(data: &[u8], protect: bool) -> Result<Zeroizing<Vec<u8>>, String> {
    use std::{
        ptr::{null, null_mut},
        slice,
    };
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
        },
    };
    use zeroize::Zeroize;
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len().try_into().map_err(|_| "Размер ключа")?,
        pbData: data.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };
    // SAFETY: input lives through the call. DPAPI allocates the output with
    // LocalAlloc. Only copy on success, wipe and release that allocation once.
    unsafe {
        let ok = if protect {
            CryptProtectData(
                &input,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 || output.pbData.is_null() {
            return Err(format!("DPAPI: {}", std::io::Error::last_os_error()));
        }
        let buf = slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let copy = Zeroizing::new(buf.to_vec());
        buf.zeroize();
        LocalFree(output.pbData.cast());
        Ok(copy)
    }
}
#[cfg(not(windows))]
pub fn transform(_: &[u8], _: bool) -> Result<Zeroizing<Vec<u8>>, String> {
    Err("Для этой платформы ещё нет защищённого хранилища".into())
}
