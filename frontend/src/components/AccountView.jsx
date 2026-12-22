import styles from "../App.module.scss";

export default function AccountView({
  accountMode,
  setAccountMode,
  accountForm,
  setAccountForm,
  accountError,
  setAccountError,
  accountLoading,
  submitAccount,
}) {
  return (
    <section className={styles.accountPage}>
      <h1>{accountMode === "login" ? "Zaloguj się" : "Utwórz konto"}</h1>
      <p>
        Po zalogowaniu ukończone treningi i pojedynki zapiszą się w historii.
      </p>
      <form className={styles.accountForm} onSubmit={submitAccount}>
        <label htmlFor="account-email">Adres e-mail</label>
        <input
          id="account-email"
          type="email"
          required
          maxLength={254}
          autoComplete="email"
          value={accountForm.email}
          onChange={(event) =>
            setAccountForm({ ...accountForm, email: event.target.value })
          }
        />
        {accountMode === "register" && (
          <>
            <label htmlFor="account-nickname">Nick</label>
            <input
              id="account-nickname"
              required
              minLength={3}
              maxLength={20}
              autoComplete="nickname"
              value={accountForm.nickname}
              onChange={(event) =>
                setAccountForm({ ...accountForm, nickname: event.target.value })
              }
            />
          </>
        )}
        <label htmlFor="account-password">Hasło</label>
        <input
          id="account-password"
          type="password"
          required
          minLength={8}
          maxLength={128}
          autoComplete={
            accountMode === "login" ? "current-password" : "new-password"
          }
          value={accountForm.password}
          onChange={(event) =>
            setAccountForm({ ...accountForm, password: event.target.value })
          }
        />
        {accountError && (
          <p role="alert" className={styles.notice}>
            {accountError}
          </p>
        )}
        <button
          className={styles.primary}
          type="submit"
          disabled={accountLoading}
        >
          {accountLoading
            ? "Proszę czekać..."
            : accountMode === "login"
              ? "Zaloguj się"
              : "Zarejestruj się"}
        </button>
      </form>
      <button
        type="button"
        className={styles.modeSwitch}
        onClick={() => {
          setAccountMode(accountMode === "login" ? "register" : "login");
          setAccountError("");
        }}
      >
        {accountMode === "login"
          ? "Nie masz konta? Zarejestruj się"
          : "Masz już konto? Zaloguj się"}
      </button>
    </section>
  );
}
